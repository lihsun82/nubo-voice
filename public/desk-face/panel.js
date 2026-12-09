const get = id => document.getElementById(id);
const start = get("start"), stop = get("stop"), hint = get("hint"), status = get("status");
const preview = get("preview"), video = get("camera"), boxes = get("boxes");
let host = window;
try { if (parent.location.origin === location.origin) host = parent; } catch { /* Standalone preview. */ }
let active = null, allowed = false, gateSerial = 0, gateRequest = null;
const bus = typeof BroadcastChannel === "function" ? new BroadcastChannel("nubo-desk-face") : null;
function resize() {
  const frame = window.frameElement;
  if (frame) frame.style.height = Math.ceil(document.querySelector("main").getBoundingClientRect().height + 4) + "px";
}
if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(document.querySelector("main"));

function end(note) {
  const s = active;
  active = null;
  if (s) {
    clearInterval(s.watch); clearInterval(s.timer); clearTimeout(s.deadline); clearTimeout(s.frameDeadline);
    s.worker?.terminate();
    s.stream?.getVideoTracks().forEach(track => { track.onended = null; track.stop(); });
    s.listeners.abort();
    if (host.nuboDeskFaceLevel === s.onLive) delete host.nuboDeskFaceLevel;
    s.samples.length = 0;
  }
  video.pause(); video.srcObject = null; boxes.replaceChildren();
  preview.hidden = true; stop.hidden = true; start.hidden = false; start.disabled = !allowed;
  hint.textContent = note; resize();
}
function revoke(note) {
  gateSerial++; gateRequest = null; allowed = false; end(note);
}
async function check() {
  if (gateRequest) return gateRequest;
  const token = gateSerial;
  gateRequest = (async () => {
    try {
      const r = await fetch("/api/desk-face", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(2200) });
      const value = r.ok ? await r.json() : null;
      if (token !== gateSerial) return false;
      allowed = value?.enabled === true;
      if (!allowed) { end(r.ok ? "後台已關閉。" : "無法確認櫃檯測試權限。"); return false; }
      if (!active) { start.disabled = false; hint.textContent = "櫃檯測試 · 本機影像"; resize(); }
      return true;
    } catch {
      if (token === gateSerial) { allowed = false; end("無法確認後台狀態，鏡頭測試已停止。"); }
      return false;
    } finally { if (token === gateSerial) gateRequest = null; }
  })();
  return gateRequest;
}

function attachMeter(s) {
  const options = { signal: s.listeners.signal };
  const add = (value, floor) => {
    if (active !== s || s.speaking || !Number.isFinite(value)) return;
    const t = performance.now();
    s.samples.push({ t, db: 20 * Math.log10(Math.max(.0001, Math.min(1, value))), floor });
    while (s.samples.length && t - s.samples[0].t > 2200) s.samples.shift();
  };
  // Existing PCM input events have already passed the desk's noise gate.
  host.addEventListener("nubo:voice-level", e => {
    if (e.detail?.source === "input") add(e.detail.level, -40);
  }, options);
  s.onLive = level => add(level, -38);
  host.nuboDeskFaceLevel = s.onLive;
  s.speaking = host.document.querySelector(".nubo-kiosk-stage")?.dataset.phase === "speaking";
  host.addEventListener("nubo-voice-phase", e => {
    const phase = e.detail?.phase;
    s.speaking = phase === "speaking";
    if (s.speaking || phase === "idle" || phase === "error") s.samples.length = 0;
  }, options);
  host.addEventListener("nubo:desk-face-stop", () => revoke("後台已關閉。"), options);
}
function draw(faces, result) {
  while (boxes.children.length > faces.length) boxes.lastChild.remove();
  faces.forEach((face, i) => {
    let box = boxes.children[i];
    if (!box) { box = document.createElement("div"); box.className = "box"; box.appendChild(document.createElement("span")); boxes.appendChild(box); }
    const kind = i === result.selected ? "selected" : i === result.candidate ? "candidate" : "other";
    if (box.dataset.kind !== kind) {
      box.dataset.kind = kind;
      box.firstChild.textContent = { candidate: "候選人", selected: "主講者", other: "入鏡者" }[kind];
    }
    Object.assign(box.style, { left: (1 - face.x - face.width) * 100 + "%", top: face.y * 100 + "%",
      width: face.width * 100 + "%", height: face.height * 100 + "%" });
  });
}
function onFrame(s, data) {
  s.inFlight = false; clearTimeout(s.frameDeadline);
  let audio;
  for (let i = s.samples.length - 1; i >= 0; i--) {
    const sample = s.samples[i];
    if (sample.t <= data.t + 35) { if (data.t - sample.t <= 175) audio = sample; break; }
  }
  const r = s.tracker.step(data.faces, data.t, audio?.db, audio?.floor);
  draw(data.faces, r);
  const note = s.speaking ? "NUBO 正在回話，持續追蹤臉部" : !audio && data.faces.length
    ? "已偵測到人臉，等待通話的麥克風音量" : r.observation;
  if (status.textContent !== note) status.textContent = note;
  hint.textContent = data.faces.length + " 人入鏡";
}
async function begin() {
  if (active || !allowed || document.hidden) return;
  const s = { listeners: new AbortController(), samples: [], inFlight: false, lastVideo: -1 };
  active = s; start.hidden = true; stop.hidden = false; preview.hidden = false;
  hint.textContent = "正在準備前鏡頭"; status.textContent = "正在確認後台開關…"; resize();
  s.watch = setInterval(() => { if (active === s) void check(); }, 2400);
  try {
    if (!await check() || active !== s) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas) {
      end("此瀏覽器無法執行鏡頭測試，可用平板 Chrome 開啟正式首頁。"); return;
    }
    status.textContent = "請允許使用前鏡頭";
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: { ideal: "user" }, width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 12, max: 15 }
    } });
    if (active !== s || document.hidden) { stream.getVideoTracks().forEach(track => track.stop()); return; }
    s.stream = stream;
    stream.getVideoTracks()[0].onended = () => { if (active === s) end("鏡頭已中斷，可再試一次。"); };
    video.srcObject = stream; await video.play(); if (active !== s) return;
    if (video.videoWidth) video.parentElement.style.aspectRatio = video.videoWidth + " / " + video.videoHeight;
    const { PrimaryTracker } = await import("./engine/primary-tracker.mjs"); if (active !== s) return;
    s.tracker = new PrimaryTracker(); attachMeter(s);
    status.textContent = "正在載入本機 Google 臉部模型…";
    s.worker = new Worker("./engine/worker.js");
    const fail = reason => { if (active === s) end(reason); };
    s.worker.onerror = () => fail("本機模型無法執行，可停止鏡頭並繼續通話。");
    s.deadline = setTimeout(() => fail("模型啟動逾時，可再試一次。"), 45000);
    s.worker.onmessage = ({ data }) => {
      if (active !== s) return;
      if (data.kind === "error") return fail("本機模型暫時無法分析畫面。");
      if (data.kind === "frame") return onFrame(s, data);
      if (data.kind !== "ready" || s.timer) return;
      clearTimeout(s.deadline); status.textContent = "請面向平板，並用原本的通話按鈕說話。";
      s.timer = setInterval(async () => {
        if (active !== s || s.inFlight || video.readyState < 2 || s.lastVideo === video.currentTime) return;
        s.lastVideo = video.currentTime; s.inFlight = true; const t = performance.now();
        s.frameDeadline = setTimeout(() => fail("平板暫時無法處理影像，已停止本次測試。"), 4500);
        try {
          const bitmap = await createImageBitmap(video);
          if (active !== s) { bitmap.close(); return; }
          s.worker.postMessage({ kind: "frame", t, bitmap }, [bitmap]);
        } catch { fail("無法讀取前鏡頭畫面，已停止本次測試。"); }
      }, 120);
    };
    s.worker.postMessage({ kind: "init" });
  } catch (error) {
    if (active === s) end(error?.name === "NotAllowedError" ? "未取得鏡頭權限。可到平板 Chrome 允許此網站使用鏡頭。" : "無法開啟前鏡頭，可確認鏡頭是否被其他程式使用。");
  }
}
start.addEventListener("click", begin);
stop.addEventListener("click", () => end("已停止鏡頭測試。"));
window.addEventListener("pagehide", () => revoke("鏡頭測試已停止。"));
window.addEventListener("pageshow", () => void check());
window.addEventListener("offline", () => revoke("連線中斷，鏡頭測試已停止。"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden && active) revoke("已離開頁面，鏡頭測試已停止。");
  else if (!document.hidden) void check();
});
if (bus) bus.onmessage = e => { if (e.data?.enabled === false) revoke("後台已關閉。"); else void check(); };
void check();
