"""Exercise the saved guest-room voice through WebRTC without making paid calls.
Run from the project root after npm run build with Playwright + Chromium.
"""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time

from playwright.sync_api import sync_playwright

SECRET = secrets.token_hex(32)
PRIVATE_CODE = secrets.token_hex(24)
EMAIL = "voice-test@example.invalid"
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    PORT = sock.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"
HEADERS = {"Origin": BASE, "x-nubo-admin-action": "1"}
OFFER = {"sdp": "v=0", "session": json.dumps({"audio": {"output": {"voice": "cedar"}}})}
ROOM = {**HEADERS, "x-nubo-voice-room": "201"}
ROOM_PROFILE = dict(roomNumber="201", assistantName="201房 NUBO", enabled=True, musicEnabled=False,
                    weatherEnabled=True, lightEnabled=False, weatherLocation="台中", lightProvider="auto",
                    lightDevice="", lightRoom="", updatedAt="", revision=2)

# Intercept the server's final multipart body. Do not save SDP, full instructions or credentials.
MOCK = r"""
const fs = require("node:fs");
const original = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input);
  if (url.startsWith("http://127.0.0.1:")) return original(input, init);
  if (url !== "https://api.openai.com/v1/realtime/calls") throw new Error("Offline test");
  const data = await new Request(url, init).text();
  const session = JSON.parse(data.split('name="session"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]);
  const text = session.instructions ?? "";
  fs.appendFileSync(process.env.VOICE_LOG, JSON.stringify({
    voice:session.audio.output.voice, male:text.includes('男聲'),
    female:/女性|女聲|女生/.test(text), hasAudio:data.includes('m=audio '),
    tools:data.includes('m=application '), model:session.model
  }) + '\n');
  return new Response(JSON.stringify({error:{message:"Offline mock complete"}}), {status: 422});
};
"""


def login(context, name, claims):
    def enc(value):
        return base64.urlsafe_b64encode(value).decode().rstrip("=")
    payload = enc(json.dumps({**claims, "expiresAt": int(time.time() * 1000) + 300000}).encode())
    signature = enc(hmac.new(SECRET.encode(), payload.encode(), hashlib.sha256).digest())
    context.add_cookies([dict(url=BASE, name=name, value=payload + "." + signature, httpOnly=True)])


def page_for(browser, room=None, owner=False):
    page = browser.new_page(viewport={"width": 390, "height": 844}, locale="zh-TW", service_workers="block")
    page.set_default_timeout(10000)
    if room is not None:
        login(page.context, "nubo_guest_device", {"id": "local-device", "room": room})
    if owner:
        login(page.context, "nubo_admin_session", {"email": EMAIL, "sub": "owner"})
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
    page.route("**/api/gemini-token*", lambda route: route.fulfill(status=503, json={"error": "offline"}))
    return page


def run(browser, folder):
    capture = folder / "offers"
    owner = page_for(browser, "201", True)
    errors = []
    owner.on("pageerror", lambda err: errors.append(str(err)[:120]))
    owner.goto(BASE + "/admin")
    selects = owner.locator("#voice select")
    selects.nth(0).select_option("openai")
    selects.nth(1).select_option("cedar")
    selects.nth(2).select_option("playful")
    with owner.expect_response(lambda r: r.url.endswith("/api/admin/config") and r.request.method == "PUT") as result:
        owner.get_by_role("button", name="儲存聲線", exact=True).click()
    assert result.value.ok and result.value.json()["voiceProfile"]["voice"] == "cedar"
    cfg = owner.request.get(BASE + "/api/guest-config").json()
    assert cfg["room"]["roomNumber"] == "201" and cfg["voiceProfile"]["voice"] == "cedar"
    owner.evaluate("""revision => {
      sessionStorage.setItem('nubo_guest_config_seen_v1', String(revision));
      localStorage.setItem('nubo_voice_profile_v2', JSON.stringify({engine:'gemini', voice:'Leda'}));
    }""", cfg["revision"])
    routes = []
    owner.on("request", lambda r: routes.append(r.method + ' ' + r.url.split('/api/')[-1].split('?')[0])
             if "gemini-token" in r.url or "realtime-token" in r.url else None)
    owner.goto(BASE + "/")
    owner.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    assert owner.locator("#nubo-openai-access").count() == 0
    owner.evaluate("""() => {
        const ctx = new AudioContext();
        const silent = ctx.createMediaStreamDestination();
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>silent.stream,configurable:true});
        window.testTrack = silent.stream.getAudioTracks()[0];
    }""")
    with owner.expect_response(lambda r: "/api/realtime-token" in r.url, timeout=16000) as result:
        owner.locator(".nubo-kiosk-orb-action").click()
    assert result.value.status == 422, (result.value.status, result.value.text()[:130])
    owner.wait_for_function("window.testTrack.readyState === 'ended'")
    assert routes == ["POST realtime-token"], routes
    sent = json.loads(capture.read_text().splitlines()[0])
    assert sent["voice"] == "cedar" and sent["male"] and not sent["female"], sent
    assert sent["hasAudio"] and sent["tools"] and not errors, (sent, errors)
    print("PASS 201 admin save / stale Leda / WebRTC / final server offer", sent, flush=True)

    front = page_for(browser, "", True)
    front_config = front.request.get(BASE + "/api/guest-config").json()
    assert front_config["room"] is None and front_config["voiceProfile"]["voice"] == "Leda"
    front.goto(BASE + "/?room=201")
    front.wait_for_function("document.documentElement.dataset.nuboRoom === 'front-desk'")
    front.wait_for_timeout(600)
    # Exercise the real setup interceptor without a live socket.
    def gemini_voice(page):
        return page.evaluate("""() => {
            const socket = Object.create(WebSocket.prototype);
            Object.defineProperty(socket, "url", {value:'wss://generativelanguage.googleapis.com/test'});
            try { socket.send('{"setup":{}}'); } catch(e) {}
            return window.testSetup?.setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName;
        }""")
    front.add_init_script("WebSocket.prototype.send = function(s){window.testSetup = JSON.parse(s)}")
    front.reload(wait_until="networkidle")
    assert gemini_voice(front) == "Leda"
    print("PASS front desk ignores room query and keeps Gemini Leda", flush=True)

    anonymous = page_for(browser)
    guest = page_for(browser, "201")
    def offer(page, headers, form=OFFER):
        return page.request.post(BASE + "/api/realtime-token", headers=headers, multipart=form).status
    assert anonymous.request.get(BASE + "/api/realtime-token?voice=cedar").status == 401
    assert offer(anonymous, {}) == 401 and offer(anonymous, ROOM) == 403
    assert offer(guest, ROOM) == 403 and offer(front, ROOM) == 403
    assert offer(owner, {**ROOM, "Origin": "https://other.invalid"}) == 403
    assert offer(owner, {**ROOM, "x-nubo-voice-room": "202"}) == 403
    assert offer(owner, ROOM, {**OFFER, "session": OFFER["session"].replace("cedar", "shimmer")}) == 409
    assert len(capture.read_text().splitlines()) == 1
    assert offer(guest, {"x-nubo-voice-access": PRIVATE_CODE}) == 422
    assert json.loads(capture.read_text().splitlines()[-1])["voice"] == "cedar"
    print("PASS private code, guest denial, wrong room, origin, stale voice, no public tokens", flush=True)
    # Deliver duplicate session updates without sending or playing real audio.
    owner.add_init_script("""
        const create = RTCPeerConnection.prototype.createDataChannel;
        RTCPeerConnection.prototype.createDataChannel = function(...args) {
            const dc = create.apply(this, args);
            window.testChannel = dc;
            window.testEvents = [];
            Object.defineProperty(dc, 'readyState', {value:'open'});
            dc.send = msg => window.testEvents.push(JSON.parse(msg));
            return dc;
        };
        RTCPeerConnection.prototype.setRemoteDescription = async function() {
            const dc = window.testChannel;
            dc.dispatchEvent(new Event("open"));
            for(const type of ["session.created", "session.updated", "session.updated"]) {
                dc.dispatchEvent(new MessageEvent("message", {data:JSON.stringify({
                    type, session:{audio:{output:{voice:"cedar"}}}
                })}));
            }
        };
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {configurable:true,value:async()=>{
            const audio = new AudioContext().createMediaStreamDestination();
            window.testTrack = audio.stream.getAudioTracks()[0];
            return audio.stream;
        }});
    """)
    owner.route("**/api/realtime-token", lambda route: route.fulfill(status=200, content_type="application/sdp", body="v=0"))
    owner.reload(wait_until="networkidle")
    owner.locator(".nubo-kiosk-orb-action").click()
    owner.wait_for_function("window.testEvents?.some(e => e.type === 'response.create')")
    openings = owner.evaluate("testEvents.filter(e => e.type === 'response.create')")
    assert len(openings) == 1 and "Hello~歡迎新寶智慧酒店，我是你的智慧管家NUBO" in openings[0]["response"]["instructions"]
    print("PASS one selected-voice greeting after repeated session updates", flush=True)
    owner.add_init_script("WebSocket.prototype.send = function(s){window.testSetup = JSON.parse(s)}")
    update = owner.request.put(BASE + "/api/admin/config", headers=HEADERS, data={
        "voiceProfile": {"engine": "gemini", "voice": "Charon", "personality": "professional"}})
    assert update.ok
    assert offer(owner, ROOM) == 403
    owner.wait_for_timeout(2650)
    assert owner.evaluate("window.testTrack?.readyState === 'live'")
    owner.locator(".nubo-kiosk-orb-action").click()
    owner.wait_for_function("typeof window.testTrack === 'undefined'")
    owner.wait_for_timeout(700)
    assert gemini_voice(owner) == "Charon"
    print("PASS automatic room update to Gemini Charon", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "mock.cjs").write_text(MOCK)
        (folder / "nubo-room-profiles.json").write_text(json.dumps({"rooms": [ROOM_PROFILE]}))
        env = {**os.environ, "NUBO_ADMIN_SESSION_SECRET": SECRET, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
               "GOOGLE_CLIENT_ID": "test-only", "GOOGLE_CLIENT_SECRET": "test-only",
               "NUBO_PUBLIC_URL": BASE, "NUBO_DATA_DIR": tmp, "NUBO_OPENAI_VOICE_ACCESS_CODE": PRIVATE_CODE,
               "NUBO_OPENAI_CUSTOM_VOICE_ID": "custom-test", "OPENAI_API_KEY": "local-only",
               "VOICE_LOG": str(folder / "offers")}
        proc = subprocess.Popen(["node", "-r", str(folder / "mock.cjs"), "node_modules/next/dist/bin/next",
                                 "start", "-H", "127.0.0.1", "-p", str(PORT)], env=env)
        try:
            for _ in range(150):
                with socket.socket() as conn:
                    if not conn.connect_ex(("127.0.0.1", PORT)):
                        break
                time.sleep(.05)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                    args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--mute-audio"])
                run(browser, folder)
                browser.close()
        finally:
            proc.terminate()
            proc.wait()
