const code = (new URLSearchParams(location.search).get("code") || "").toUpperCase();
const status = document.querySelector("#status");
const events = document.querySelector("#events");
const grid = document.querySelector("#devices");
document.querySelector("#code").textContent = code;
const devices = new Map();
let selectedId = null;
if (!code) location.href = "/";

const scheme = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${scheme}://${location.host}/ws?role=operator&code=${encodeURIComponent(code)}`);
ws.binaryType = "blob";

function ensureDevice(id, name = "Android device") {
  if (devices.has(id)) return devices.get(id);
  document.querySelector("#empty")?.remove();
  const card = document.createElement("article");
  card.className = "device-card";
  card.dataset.deviceId = id;
  card.innerHTML = `<div class="device-title"><strong></strong><span class="status"><i class="dot"></i><span>Control unknown</span></span></div><img alt="Shared screen" draggable="false"><p class="device-event"></p>`;
  card.querySelector("strong").textContent = name;
  grid.append(card);
  const device = { id, name, card, screen: card.querySelector("img"), lastUrl: null, down: null };
  devices.set(id, device);
  bindScreen(device);
  selectDevice(selectedId || id);
  return device;
}

function selectDevice(id) {
  selectedId = id;
  for (const device of devices.values()) device.card.classList.toggle("selected", device.id === id);
}

function bindScreen(device) {
  const point = (e) => { const r=device.screen.getBoundingClientRect(); return {x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))}; };
  device.screen.addEventListener("pointerdown", (e) => { selectDevice(device.id); device.down={...point(e),at:Date.now()}; device.screen.setPointerCapture(e.pointerId); });
  device.screen.addEventListener("pointerup", (e) => {
    if (!device.down || ws.readyState !== WebSocket.OPEN) return;
    const end=point(e), distance=Math.hypot(end.x-device.down.x,end.y-device.down.y);
    const action=distance<.025?{type:"tap",x:end.x,y:end.y}:{type:"swipe",from:{x:device.down.x,y:device.down.y},to:end,duration:Math.min(1200,Math.max(250,Date.now()-device.down.at))};
    ws.send(JSON.stringify({...action,deviceId:device.id})); device.down=null;
  });
  device.screen.addEventListener("pointercancel",()=>{device.down=null;});
}

ws.onmessage = async (event) => {
  if (event.data instanceof Blob) {
    const id=(await event.data.slice(0,9).text()).trim();
    if (!/^[a-f0-9]{8}$/.test(id)) return;
    const device=ensureDevice(id); if(device.lastUrl) URL.revokeObjectURL(device.lastUrl);
    device.lastUrl=URL.createObjectURL(event.data.slice(9)); device.screen.src=device.lastUrl; return;
  }
  const message=JSON.parse(event.data);
  if(message.type==="presence") {
    const online=new Set(message.devices.map(d=>d.id));
    for(const descriptor of message.devices) ensureDevice(descriptor.id,descriptor.name);
    for(const [id,device] of devices) if(!online.has(id)){if(device.lastUrl)URL.revokeObjectURL(device.lastUrl);device.card.remove();devices.delete(id);}
    if(!devices.has(selectedId)) selectDevice(devices.keys().next().value||null);
    status.classList.toggle("online",devices.size>0);status.querySelector("span").textContent=devices.size?`${devices.size} device${devices.size===1?"":"s"} connected`:"Waiting for devices";
    if(!devices.size&&!document.querySelector("#empty")){const p=document.createElement("p");p.id="empty";p.textContent="Waiting for Android devices to join this code…";grid.append(p);}
  } else if(message.deviceId) {
    const device=ensureDevice(message.deviceId,message.deviceName);
    if(message.type==="deviceInfo"){const badge=device.card.querySelector(".status");badge.classList.toggle("online",message.controlEnabled);badge.querySelector("span").textContent=message.controlEnabled?"Control enabled":"Enable control";}
    if(message.type==="event"){device.card.querySelector(".device-event").textContent=message.message;events.textContent=`${device.name}: ${message.message}`;}
  }
};
ws.onclose=()=>{status.classList.remove("online");status.querySelector("span").textContent="Session closed";};
document.querySelectorAll("[data-key]").forEach(button=>button.onclick=()=>{if(selectedId&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"key",key:button.dataset.key,deviceId:selectedId}));});
