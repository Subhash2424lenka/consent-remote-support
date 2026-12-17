import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import helmet from "helmet";
import { WebSocketServer, WebSocket } from "ws";

const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "16kb" }));
app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ status: "ok" }));

const sessions = new Map();
const SESSION_TTL = 15 * 60 * 1000;

const createCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();
const publicSession = (session) => ({
  code: session.code,
  expiresAt: session.expiresAt,
  deviceConnected: session.devices.size > 0,
  devices: [...session.devices.entries()].map(([id, entry]) => ({ id, name: entry.name })),
  operatorConnected: session.operator?.readyState === WebSocket.OPEN,
});

app.post("/api/sessions", (_req, res) => {
  let code;
  do code = createCode(); while (sessions.has(code));
  const session = { code, createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL, devices: new Map() };
  sessions.set(code, session);
  res.status(201).json({ ...publicSession(session), joinUrl: `${origin(_req)}/join.html?code=${code}` });
});

app.get("/api/sessions/:code", (req, res) => {
  const session = validSession(req.params.code);
  if (!session) return res.status(404).json({ error: "Session not found or expired" });
  res.json(publicSession(session));
});

function origin(req) {
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0].trim();
  return `${req.protocol}://${forwardedHost || req.get("host")}`;
}

function validSession(rawCode) {
  const code = String(rawCode || "").toUpperCase();
  const session = sessions.get(code);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    closeSession(session, 4001, "Session expired");
    sessions.delete(code);
    return null;
  }
  return session;
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws") return socket.destroy();
  const session = validSession(url.searchParams.get("code"));
  const role = url.searchParams.get("role");
  if (!session || !["device", "operator"].includes(role)) return reject(socket, 401, "Invalid session");
  if (role === "operator" && session.operator?.readyState === WebSocket.OPEN) return reject(socket, 409, "operator already connected");
  const name = String(url.searchParams.get("name") || "Android device").slice(0, 60);
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, { session, role, name }));
});

wss.on("connection", (ws, { session, role, name }) => {
  const deviceId = role === "device" ? crypto.randomBytes(4).toString("hex") : null;
  if (role === "device") session.devices.set(deviceId, { ws, name });
  else session.operator = ws;
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  notify(session, { type: "presence", ...publicSession(session) });

  ws.on("message", (data, isBinary) => {
    if (role === "device") {
      const operator = session.operator;
      if (operator?.readyState !== WebSocket.OPEN) return;
      if (isBinary) operator.send(Buffer.concat([Buffer.from(`${deviceId}\n`), data]), { binary: true });
      else if (data.length <= 16_384) {
        const message = safeJson(data);
        if (message) operator.send(JSON.stringify({ ...message, deviceId, deviceName: name }));
      }
      return;
    }
    if (isBinary) return;
    const message = safeJson(data);
    if (!message) return;
    const target = message.deviceId ? session.devices.get(message.deviceId) : [...session.devices.values()][0];
    if (target?.ws.readyState === WebSocket.OPEN) target.ws.send(JSON.stringify(message));
  });

  ws.on("close", () => {
    if (role === "device") session.devices.delete(deviceId);
    else if (session.operator === ws) session.operator = null;
    notify(session, { type: "presence", ...publicSession(session) });
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  for (const [code, session] of sessions) {
    if (session.expiresAt <= Date.now()) { closeSession(session, 4001, "Session expired"); sessions.delete(code); }
  }
}, 30_000);
heartbeat.unref();
wss.on("close", () => clearInterval(heartbeat));

function notify(session, message) {
  const payload = JSON.stringify(message);
  if (session.operator?.readyState === WebSocket.OPEN) session.operator.send(payload);
}
function closeSession(session, code, reason) {
  session.operator?.close(code, reason);
  for (const { ws } of session.devices.values()) ws.close(code, reason);
}
function safeJson(data) { try { return JSON.parse(data.toString()); } catch { return null; } }
function reject(socket, status, message) {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Remote Support listening on http://localhost:${port}`));

export { app, server };
