import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { server } from "../server.js";

test("creates and reads a temporary session", async () => {
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const created = await fetch(`${base}/api/sessions`, { method: "POST" });
  assert.equal(created.status, 201);
  const session = await created.json();
  assert.match(session.code, /^[A-F0-9]{8}$/);
  const read = await fetch(`${base}/api/sessions/${session.code}`);
  assert.equal(read.status, 200);
  assert.equal((await read.json()).code, session.code);
});

test("generates HTTPS invitation links behind a trusted proxy", async () => {
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/sessions`, {
    method: "POST",
    headers: { "x-forwarded-proto": "https", "x-forwarded-host": "support.example.test" },
  });
  const session = await response.json();
  assert.match(session.joinUrl, /^https:\/\/support\.example\.test\//);
});

test("connects multiple devices and routes controls to the selected device", async () => {
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const session = await (await fetch(`${base}/api/sessions`, { method: "POST" })).json();
  const wsBase = `ws://127.0.0.1:${address.port}/ws?code=${session.code}`;
  const operator = new WebSocket(`${wsBase}&role=operator`);
  await opened(operator);
  const bothConnected = untilMessage(operator, (value) => value.type === "presence" && value.devices.length === 2);
  const phoneA = new WebSocket(`${wsBase}&role=device&name=Phone%20A`);
  const phoneB = new WebSocket(`${wsBase}&role=device&name=Phone%20B`);
  await Promise.all([opened(phoneA), opened(phoneB)]);
  const presence = await bothConnected;
  const phoneBId = presence.devices.find((device) => device.name === "Phone B").id;
  const receivedA = [];
  phoneA.on("message", (data) => receivedA.push(data.toString()));
  const phoneBCommand = untilMessage(phoneB, (value) => value.type === "tap");
  operator.send(JSON.stringify({ type: "tap", deviceId: phoneBId, x: 0.4, y: 0.6 }));
  const command = await phoneBCommand;
  assert.equal(command.deviceId, phoneBId);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(receivedA.some((raw) => raw.includes('"type":"tap"')), false);
  operator.close(); phoneA.close(); phoneB.close();
});

function opened(ws) {
  return new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
}

function untilMessage(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("Timed out waiting for WebSocket message")); }, 2000);
    const listener = (data, isBinary) => {
      if (isBinary) return;
      const value = JSON.parse(data.toString());
      if (predicate(value)) { cleanup(); resolve(value); }
    };
    const cleanup = () => { clearTimeout(timer); ws.off("message", listener); };
    ws.on("message", listener);
  });
}

test.after(() => server.close());
