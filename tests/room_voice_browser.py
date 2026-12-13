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
ROOM = {"Origin": BASE, "x-nubo-voice-room": "201"}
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
  const first = !fs.existsSync(process.env.VOICE_LOG);
  fs.appendFileSync(process.env.VOICE_LOG, JSON.stringify({
    voice:session.audio.output.voice, male:text.includes('男聲'),
    female:/女性|女聲|女生/.test(text), hasAudio:data.includes('m=audio '),
    tools:data.includes('m=application '), model:session.model
  }) + '\n');
  if (first) return new Response(JSON.stringify({error:{message:"Private upstream diagnostic"}}), {status: 401});
  return new Response("v=0\r\n", {status: 200,headers:{"content-type":"application/sdp"}});
};
"""


def login(context, name, claims, lifetime=300):
    def enc(value):
        return base64.urlsafe_b64encode(value).decode().rstrip("=")
    payload = enc(json.dumps({**claims, "expiresAt": int((time.time() + lifetime) * 1000)}).encode())
    signature = enc(hmac.new(SECRET.encode(), payload.encode(), hashlib.sha256).digest())
    context.add_cookies([dict(url=BASE, name=name, value=payload + "." + signature, httpOnly=True)])


def page_for(browser, room=None, owner=False):
    # Block off-origin requests below. Playwright's service_workers="block"
    # injects a navigator.serviceWorker read into sandboxed avatar frames.
    page = browser.new_page(viewport={"width": 390, "height": 844}, locale="zh-TW")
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
    owner = page_for(browser, owner=True)
    errors = []
    owner.on("pageerror", lambda err: errors.append(str(err)[:120]))
    owner.goto(BASE + "/admin")
    # Exercise the shared opt-out path rather than bypassing Live via the native bridge.
    voice_url = BASE + "/api/admin/web-voice"
    live = owner.request.get(voice_url).json()["settings"]
    assert owner.request.put(voice_url, headers=HEADERS, data={**live, "enabled":False}).ok
    selects = owner.locator("#voice select")
    selects.nth(0).select_option("openai")
    selects.nth(1).select_option("cedar")
    selects.nth(2).select_option("playful")
    with owner.expect_response(lambda r: r.url.endswith("/api/admin/config") and r.request.method == "PUT") as result:
        owner.get_by_role("button", name="儲存聲線", exact=True).click()
    assert result.value.ok and result.value.json()["voiceProfile"]["voice"] == "cedar"
    # Pair via the real owner API. Reopen in a fresh X1-like browser session
    # carrying only the persistent device cookie, no owner login or private code.
    paired = owner.request.post(BASE + "/api/admin/pairing", headers=HEADERS, data={"room":"201","thisDevice":True})
    assert paired.ok
    issued = next(c for c in owner.context.cookies() if c["name"] == "nubo_guest_device")
    assert issued["httpOnly"] and issued["secure"] and issued["expires"] > time.time() + 150 * 86400
    assert owner.request.delete(BASE + "/api/admin/session", headers=HEADERS).ok
    owner.context.close()
    tablet = page_for(browser)
    tablet.add_init_script("window.NuboNative = {}")  # Original engine selected centrally for X1 and Web.
    # Production is HTTPS, this test server is local HTTP.
    tablet.context.add_cookies([dict(url=BASE, name=issued["name"], value=issued["value"], httpOnly=True)])
    tablet.on("pageerror", lambda err: errors.append(str(err)[:120]))
    assert tablet.request.get(BASE + "/api/admin/config").status == 401
    cfg = tablet.request.get(BASE + "/api/guest-config").json()
    assert cfg["room"]["roomNumber"] == "201" and cfg["voiceProfile"]["voice"] == "cedar"
    tablet.add_init_script(f"""
      if (window.top === window && !sessionStorage.getItem('nubo_guest_config_seen_v1')) {{
        sessionStorage.setItem('nubo_openai_voice_access_v1', 'discard-this-old-trial-value');
        sessionStorage.setItem('nubo_guest_config_seen_v1', '{cfg["revision"]}');
        localStorage.setItem('nubo_voice_profile_v2', JSON.stringify({{engine:'gemini', voice:'Leda'}}));
      }}
    """)
    routes = []
    tablet.on("request", lambda r: routes.append(r.method + ' ' + r.url.split('/api/')[-1].split('?')[0])
             if "gemini-token" in r.url or "realtime-token" in r.url else None)
    tablet.goto(BASE + "/")
    tablet.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    assert tablet.locator("#nubo-openai-access, input[type=password]").count() == 0
    assert "本次使用授權" not in tablet.locator("body").inner_text()
    assert tablet.evaluate("!sessionStorage.getItem('nubo_openai_voice_access_v1')")
    tablet.evaluate("""() => {
        const ctx = new AudioContext();
        const silent = ctx.createMediaStreamDestination();
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>silent.stream,configurable:true});
        window.testTrack = silent.stream.getAudioTracks()[0];
    }""")
    with tablet.expect_response(lambda r: "/api/realtime-token" in r.url, timeout=16000) as result:
        tablet.locator(".nubo-kiosk-dock .nubo-phone-button").click()
    assert result.value.status == 502
    headers = result.value.request.headers
    assert headers.get("x-nubo-voice-room") == "201"
    assert "x-nubo-voice-access" not in headers and "x-nubo-admin-action" not in headers
    assert "Private upstream diagnostic" not in tablet.locator("body").inner_text()
    tablet.get_by_text("語音服務暫時無法使用，請聯絡櫃檯。", exact=True).wait_for()
    assert "授權碼" not in tablet.locator("body").inner_text()
    tablet.wait_for_function("window.testTrack.readyState === 'ended'")
    assert routes == ["POST realtime-token"], routes
    sent = json.loads(capture.read_text().splitlines()[0])
    assert sent["voice"] == "cedar" and sent["male"] and not sent["female"], sent
    assert sent["hasAudio"] and sent["tools"] and not errors, (sent, errors)
    print("PASS 201 admin logout / app restart / no code, no private diagnostic / Cedar", sent, flush=True)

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
    front.wait_for_function("document.documentElement.dataset.nuboRoom === 'front-desk'")
    assert gemini_voice(front) == "Leda"
    print("PASS front desk ignores room query and keeps Gemini Leda", flush=True)

    anonymous = page_for(browser)
    guest = page_for(browser, "201")
    def offer(page, headers, form=OFFER):
        return page.request.post(BASE + "/api/realtime-token", headers=headers, multipart=form).status
    assert anonymous.request.get(BASE + "/api/realtime-token?voice=cedar").status == 401
    assert offer(anonymous, {}) == 401 and offer(anonymous, ROOM) == 403
    assert guest.request.get(BASE + "/api/realtime-token?voice=cedar", headers=ROOM).status == 401
    assert offer(front, ROOM) == 403
    assert offer(tablet, {"x-nubo-voice-room":"201"}) == 403
    assert offer(tablet, {**ROOM, "sec-fetch-site":"cross-site"}) == 403
    expired = page_for(browser)
    login(expired.context, "nubo_guest_device", {"id": "expired", "room":"201"}, lifetime=-10)
    expired_status = offer(expired, ROOM)
    assert expired_status == 403, expired_status
    tampered = page_for(browser)
    tampered.context.add_cookies([dict(url=BASE, name=issued["name"], value=issued["value"]+"bad")])
    assert offer(tampered, ROOM) == 403
    disabled = page_for(browser, "202")
    assert offer(disabled, {**ROOM, "x-nubo-voice-room":"202"}) == 403
    assert offer(tablet, {**ROOM, "Origin": "https://other.invalid"}) == 403
    assert offer(tablet, {**ROOM, "x-nubo-voice-room": "202"}) == 403
    assert offer(tablet, ROOM, {**OFFER, "session": OFFER["session"].replace("cedar", "shimmer")}) == 409
    assert len(capture.read_text().splitlines()) == 1
    renewal = guest.request.post(BASE + "/api/realtime-token", headers=ROOM, multipart=OFFER)
    assert renewal.status == 200, renewal.status
    renewed = next(c for c in guest.context.cookies() if c["name"] == "nubo_guest_device")
    assert renewed["secure"] and renewed["httpOnly"] and renewed["expires"] > time.time() + 150 * 86400
    payload = json.loads(base64.urlsafe_b64decode(renewed["value"].split(".")[0] + "==="))
    assert payload["id"] == "local-device" and payload["room"] == "201"
    assert guest.request.get(BASE + "/api/admin/config").status == 401
    assert offer(anonymous, {"x-nubo-voice-access": PRIVATE_CODE}) == 200
    assert json.loads(capture.read_text().splitlines()[-1])["voice"] == "cedar"
    print("PASS same-device renewal, disabled/expired/forged/wrong-room & cross-site denial, no public tokens", flush=True)
    # Only allow fixed error categories from a signed, enabled room.
    issue_url = BASE + "/api/guest/voice-status"
    diag = {"Origin":BASE, "x-nubo-voice-stage":"rtc_failed"}
    assert anonymous.request.post(issue_url, headers=diag).status == 403
    assert front.request.post(issue_url, headers=diag).status == 403
    assert disabled.request.post(issue_url, headers=diag).status == 403
    assert tablet.request.post(issue_url, headers={**diag,"Origin":"https://other.invalid"}).status == 403
    assert tablet.request.post(issue_url, headers={**diag,"x-nubo-voice-stage":"untrusted"}).status == 400
    assert tablet.request.post(issue_url, headers=diag, data="untrusted").status == 400
    # Simulate a real channel without sending or playing audio. The service
    # may create a session well before acknowledging the tools update.
    tablet.add_init_script("""
        const create = RTCPeerConnection.prototype.createDataChannel;
        RTCPeerConnection.prototype.createDataChannel = function(...args) {
            const dc = create.apply(this, args);
            window.testPeer = this;
            window.testChannel = dc;
            window.testEvents = [];
            Object.defineProperty(dc, 'readyState', {value:'open'});
            dc.send = msg => window.testEvents.push(JSON.parse(msg));
            return dc;
        };
        RTCPeerConnection.prototype.setRemoteDescription = async function() {
            const dc = window.testChannel;
            dc.dispatchEvent(new Event("open"));
            window.emit = (type, extra={}) => dc.dispatchEvent(new MessageEvent("message", {
                data: JSON.stringify({type, ...extra})
            }));
            window.changeState = value => {
                Object.defineProperty(this,'connectionState',{value,configurable:true});
                this.dispatchEvent(new Event("connectionstatechange"));
            };
            changeState("connected");
            if (window.testEarly) emit("input_audio_buffer.speech_started");
            emit("session.created", {session:{audio:{output:{voice:{id:window.testVoice || "cedar"}}}}});
        };
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {configurable:true,value:async()=>{
            const audio = new AudioContext().createMediaStreamDestination();
            window.testTrack = audio.stream.getAudioTracks()[0];
            return audio.stream;
        }});
    """)
    tablet.reload(wait_until="networkidle")
    tablet.locator(".nubo-kiosk-dock .nubo-phone-button").click()
    tablet.wait_for_function("window.testEvents?.some(e => e.type === 'response.create')")
    tablet.evaluate("""() => {
        emit('error', {error:{code:'response_cancel_not_active'}});
        emit('error', {error:{event_id:'nubo_tuning'}});
        emit('output_audio_buffer.started');
        for (let i=0;i<2;i++) emit('session.updated', {session:{audio:{output:{voice:'cedar'}}}});
        changeState('disconnected');
    }""")
    tablet.wait_for_timeout(150)
    def phase():
        return tablet.locator(".nubo-kiosk-stage").get_attribute("data-phase")
    assert phase() == "listening"
    tablet.evaluate("changeState('connected')")
    tablet.wait_for_timeout(3150)
    assert phase() == "listening" and tablet.evaluate("testTrack.readyState") == "live"
    openings = tablet.evaluate("testEvents.filter(e => e.type === 'response.create')")
    assert len(openings) == 1 and "Hello~歡迎新寶智慧酒店，我是你的智慧管家NUBO" in openings[0]["response"]["instructions"]
    tools = tablet.evaluate("testEvents.find(e => e.session?.tools)?.session.tools.map(t => t.name)")
    assert "pms_check_availability" in tools and "get_weather" in tools
    assert not {"delegate_work","device_setting","google_home_light","delegated_work_status"}.intersection(tools)
    assert tablet.request.get(BASE + "/api/admin/config").status == 401
    print("PASS guest call succeeds after restart with no code, one greeting, kiosk-only tools", flush=True)
    def failure(action, expected):
        with tablet.expect_response(lambda r: r.url == issue_url, timeout=15000) as result:
            action()
        response = result.value
        assert response.status == 204, (response.status, expected)
        assert response.request.headers.get("x-nubo-voice-stage") == expected
        assert response.request.post_data is None
        tablet.wait_for_function("testTrack.readyState === 'ended'")
        assert tablet.locator("audio[data-nubo-voice-output]").count() == 0 and phase() == "error"
        assert tablet.locator(".nubo-kiosk-response [role=alert]").count() == 1
        assert "Private upstream" not in tablet.locator("body").inner_text()
    def dial():
        tablet.locator(".nubo-kiosk-dock .nubo-phone-button").click()
    failure(lambda: tablet.evaluate("changeState('failed')"), "rtc_failed")
    assert "點我說話" in tablet.locator(".voice-transcript").inner_text()
    tablet.evaluate("window.testVoice = 'shimmer'")
    failure(dial, "voice_mismatch")
    assert tablet.evaluate("testEvents.every(e => e.type !== 'response.create')")
    tablet.evaluate("window.testVoice = 'cedar'; window.testEarly = true")
    dial()
    tablet.wait_for_function("testTrack.readyState === 'live' && document.querySelector('.nubo-kiosk-stage').dataset.phase==='listening'")
    tablet.evaluate("emit('session.updated')")
    assert tablet.evaluate("testEvents.every(e => e.type !== 'response.create')")
    failure(lambda: tablet.evaluate("""emit('error', {error:{event_id:'nubo_tools',
            message:'Private upstream diagnostic'}})"""), "tools_rejected")
    tablet.evaluate("window.testEarly = false")
    dial()
    tablet.wait_for_function("testEvents.some(e => e.type === 'response.create')")
    tablet.evaluate("emit('output_audio_buffer.started')")
    assert not errors, errors
    print("PASS early speech, delayed update, recoverable error, disconnect cleanup, voice guard, safe retry", flush=True)
    tablet.add_init_script("WebSocket.prototype.send = function(s){window.testSetup = JSON.parse(s)}")
    update = front.request.put(BASE + "/api/admin/config", headers=HEADERS, data={
        "voiceProfile": {"engine": "gemini", "voice": "Charon", "personality": "professional"}})
    assert update.ok
    assert offer(tablet, ROOM) == 403
    tablet.wait_for_timeout(2650)
    assert tablet.evaluate("window.testTrack?.readyState === 'live'")
    tablet.locator(".nubo-kiosk-dock .nubo-phone-button").click()
    tablet.wait_for_function("typeof window.testTrack === 'undefined'")
    tablet.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    tablet.wait_for_load_state("networkidle")
    assert gemini_voice(tablet) == "Charon"
    print("PASS automatic room update to Gemini Charon", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "mock.cjs").write_text(MOCK)
        (folder / "nubo-room-profiles.json").write_text(json.dumps({"rooms": [ROOM_PROFILE, {**ROOM_PROFILE, "roomNumber":"202", "enabled":False}]}))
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
