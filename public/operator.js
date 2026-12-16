const params = new URLSearchParams(location.search);
const code = (params.get("code") || "").toUpperCase();
const screen = document.querySelector("#screen");
const status = document.querySelector("#status");
const controlStatus = document.querySelector("#controlStatus");
const events = document.querySelector("#events");
document.querySelector("#code").textContent = code;
let lastUrl, down;

if (!code) location.href = "/";
const scheme = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${scheme}://${location.host}/ws?role=operator&code=${encodeURIComponent(code)}`);
ws.binaryType = "blob";
ws.onmessage = (event) => {
  if (event.data instanceof Blob) {
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = URL.createObjectURL(event.data);
    screen.src = lastUrl;
    return;
  }
  const message = JSON.parse(event.data);
  if (message.type === "presence") {
    status.classList.toggle("online", message.deviceConnected);
    status.querySelector("span").textContent = message.deviceConnected ? "Device connected" : "Waiting for device";
  } else if (message.type === "deviceInfo") {
    controlStatus.classList.toggle("online", message.controlEnabled);
    controlStatus.querySelector("span").textContent = message.controlEnabled ? "Remote control enabled" : "Enable control on phone";
  } else if (message.type === "event") {
    events.textContent = message.message;
    if (message.code === "CONTROL_DISABLED") {
      controlStatus.classList.remove("online");
      controlStatus.querySelector("span").textContent = "Enable control on phone";
    }
  }
};
ws.onclose = () => { status.classList.remove("online"); status.querySelector("span").textContent = "Session closed"; };

function point(e) {
  const r = screen.getBoundingClientRect();
  return { x: Math.max(0, Math.min(1, (e.clientX-r.left)/r.width)), y: Math.max(0, Math.min(1, (e.clientY-r.top)/r.height)) };
}
screen.addEventListener("pointerdown", (e) => { down = { ...point(e), at: Date.now() }; screen.setPointerCapture(e.pointerId); });
screen.addEventListener("pointerup", (e) => {
  if (!down || ws.readyState !== WebSocket.OPEN) return;
  const end = point(e), distance = Math.hypot(end.x-down.x, end.y-down.y);
  ws.send(JSON.stringify(distance < .025 ? { type:"tap", x:end.x, y:end.y } : { type:"swipe", from:{x:down.x,y:down.y}, to:end, duration:Math.min(1200,Math.max(250,Date.now()-down.at)) }));
  down = null;
});
screen.addEventListener("pointercancel", () => { down = null; });
document.querySelectorAll("[data-key]").forEach(b => b.onclick = () => ws.send(JSON.stringify({ type:"key", key:b.dataset.key })));
