"""After npm run build, use two local Chrome peers with fake microphones.
No OpenAI credentials, real hotel data, or external calls are used.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, EMAIL, HEADERS, PORT, SECRET, ROOM_PROFILE, page_for

CONFIG = "/api/admin/web-voice"
WEB = {"Origin": BASE, "X-Nubo-Web-App": "1"}
ENDPOINT = "/api/web-voice"
LINK = BASE + "/admin?preview=gpt-live-1.1#voice"

# Only the external provider is mocked. Run the actual built Next.js route,
# including same-origin checks, administrator session and session serialization.
PROVIDER = r"""
const fs = require("node:fs");
const send = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url ?? String(input);
  if (url.startsWith("http://127.0.0.1:")) return send(input, init);
  if (url !== "https://api.openai.com/v1/live/sessions") throw new Error("offline");
  const req = new Request(url, init);
  const {session, transport} = await req.json();
  if (req.method !== "POST" || req.headers.get("authorization") !== "Bearer local-only" ||
      transport.type !== "webrtc" || !transport.sdp.includes("m=audio ")) throw new Error("invalid offer");
  const dir = process.env.NUBO_DATA_DIR;
  fs.writeFileSync(dir+"/settings", JSON.stringify(session));
  if (fs.existsSync(dir+"/denied")) {
    return Response.json({error:{message:"private provider diagnostic"}}, {status:403});
  }
  const sdp = fs.readFileSync(dir+"/answer", "utf8");
  return Response.json({session:{id:"local"}, transport:{type:"webrtc",sdp}}, {status:201});
};
"""

ANSWER = """async sdp => {
  const pc = window.other = new RTCPeerConnection();
  const mic = await navigator.mediaDevices.getUserMedia({audio:true});
  pc.addTrack(mic.getAudioTracks()[0], mic);
  await pc.setRemoteDescription({type:'offer',sdp});
  await pc.setLocalDescription(await pc.createAnswer());
  await new Promise(resolve=>{
    pc.onicegatheringstatechange = () => { if(pc.iceGatheringState === 'complete') resolve(); };
    pc.onicegatheringstatechange();
  });
  return pc.localDescription.sdp;
}"""


def run(browser, directory):
    anon = page_for(browser)
    owner = page_for(browser, owner=True)
    guest = page_for(browser, room="201")
    front = page_for(browser, room="", owner=True)
    disabled = page_for(browser, room="202")
    native = page_for(browser, room="201")
    native.add_init_script("window.NuboNative = {}")
    correct = {**WEB, "X-Nubo-Voice-Room":"201"}
    assert anon.request.post(BASE + ENDPOINT, data={}, headers=WEB).status == 401
    assert guest.request.get(BASE + CONFIG).status == 401
    assert guest.request.put(BASE + CONFIG, headers=HEADERS, data={}).status == 401
    assert guest.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 403
    assert guest.request.post(BASE + ENDPOINT, headers={**correct,"X-Nubo-Voice-Room":"203"}, data={}).status == 403
    assert guest.request.post(BASE + ENDPOINT, headers={**correct,"Origin":"https://elsewhere.invalid"}, data={}).status == 403
    assert disabled.request.post(BASE + ENDPOINT, headers={**WEB,"X-Nubo-Voice-Room":"202"}, data={}).status == 403
    assert front.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 403
    assert owner.request.post(BASE + ENDPOINT, headers=correct, data={}).status == 401
    assert owner.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 400
    assert owner.request.put(BASE + CONFIG, headers=HEADERS, data={"voice":"sol"}).status == 400
    assert owner.request.put(BASE + CONFIG, headers=WEB, data={}).status == 403
    original = owner.request.get(BASE + "/api/admin/config").json()
    for other in [anon, front, native, disabled]:
        other.goto(BASE + "/?room=201", wait_until="load")
        other.locator(".nubo-kiosk-orb-action").wait_for()
        other.wait_for_timeout(550)
        assert not other.locator("[data-nubo-web-call]").count()
        other.close()
    print("PASS paired room and same-origin checks, no public, X1, disabled or front desk takeover",flush=True)
    owner.goto(LINK)
    owner.get_by_label("網頁聲線", exact=True).wait_for()
    assert owner.get_by_label("網頁語音核心").input_value() == "gpt-live-1.1"
    assert owner.get_by_label("網頁聲線", exact=True).input_value() == "marin"
    assert owner.locator("#web-voice input").evaluate_all("xs=>xs.map(x=>x.value)") == ["1.09","22","3","56"]
    assert "試講" not in owner.locator("body").inner_text()
    assert owner.evaluate("document.documentElement.scrollWidth<=innerWidth")
    if os.environ.get("WEB_SCREENSHOT"):
        owner.locator("#web-voice").screenshot(path=os.environ["WEB_SCREENSHOT"])
    assert not (directory/"settings").exists()
    print("PASS screenshot defaults, no preview buttons, no calls from settings", flush=True)
    page = guest
    errors, writes = [], []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("request",lambda r:writes.append(r.url) if r.method!="GET" else None)
    # Negotiate real SDP and media tracks. Simulate the provider event stream
    # independently of the network so this also runs in sandboxes without UDP.
    page.add_init_script("""
        window.commands = [];
        window.emit = event => window.channel.onmessage({data:JSON.stringify(event)});
        const NativePC = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePC {
          createDataChannel(name) {
            super.createDataChannel(name);
            window.channel = {
              label:name, readyState:"connecting",
              send(data) {
                window.command = JSON.parse(data).type;
                window.commands.push(JSON.parse(data));
                if (window.command === 'session.close') {
                  this.onmessage({data:JSON.stringify({type:'session.closed'})});
                }
              },
              close() { this.readyState = "closed"; }
            };
            return window.channel;
          }
          async setRemoteDescription(answer) {
            await super.setRemoteDescription(answer);
            window.channel.readyState = "open";
            window.channel.onmessage({data:JSON.stringify({type:'session.started'})});
          }
        };
        const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async opts => {
          const stream = await gum(opts);
          window.localMic = stream.getAudioTracks()[0];
          return stream;
        };""")

    peer = browser.new_page()
    peer.goto(BASE + "/api/admin/session")

    def answer(route):
        body = route.request.post_data_json
        assert set(body) == {"language","sdp"}
        assert route.request.headers["x-nubo-voice-room"] == "201"
        (directory / "answer").write_text(peer.evaluate(ANSWER, body["sdp"]))
        route.continue_()

    page.route("**" + ENDPOINT, answer)
    page.goto(BASE + "/",wait_until="load")
    page.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    button = page.locator("[data-nubo-web-call] .nubo-kiosk-orb-action")
    button.wait_for()
    page.wait_for_timeout(650)
    assert not page.evaluate("!!window.localMic")
    assert not (directory/"settings").exists()
    button.click()
    page.wait_for_function("window.channel?.readyState==='open' && document.querySelector('[data-nubo-web-call] audio').srcObject")
    session = json.loads((directory / "settings").read_text())
    assert session["model"] == "gpt-live-1.1" and session["audio"] == {"output":{"voice":"marin"}}
    assert all(v in session["instructions"] for v in ["1.09","音高 22","明亮度 3","頓挫感 56","NUBO"])
    assert session["input"][0]["role"]=="developer" and session["store"] is False
    tools = [t["name"] for t in session["delegation"]["responses"]["tools"]]
    assert "pms_check_availability" in tools and "show_room_photos" in tools and "get_weather" in tools
    assert not {"google_home_light","gmail_search","open_desktop_app","device_setting"}.intersection(tools)
    page.evaluate("""() => {
        emit({type:'session.input_transcript.delta',delta:'請問幾點退房'});
        emit({type:'session.output_transcript.delta',delta:'上午十一點退房。'});
    }""")
    page.get_by_text("上午十一點退房。", exact=True).wait_for()
    page.evaluate("""() => {
        const event = (name,id,args) => emit({type:'response.event',event:{
            type:'response.output_item.done',item:{type:'function_call',call_id:id,name,arguments:JSON.stringify(args)}}});
        event('get_guest_guide','guide',{topic:'self_checkin'});
        event('get_guest_guide','guide',{topic:'self_checkin'});
        event('open_desktop_app','private',{});
        event('google_home_light','light',{action:'on',room:'202'});
    }""")
    page.wait_for_function("commands.filter(x=>x.type==='response.item.create').length===3")
    results=page.evaluate("Object.fromEntries(commands.filter(x=>x.item).map(x=>[x.item.call_id,JSON.parse(x.item.output).ok]))")
    assert results=={"guide":True,"private":False,"light":False},results
    assert page.evaluate("commands.filter(x=>x.type==='response.create').length===3")
    print("PASS normal home call, browser SDP, server-selected Marin, greeting, captions, tool isolation and deduplication",flush=True)
    owner.get_by_label("網頁聲線",exact=True).select_option("gleam")
    with owner.expect_response(lambda r: r.url.endswith(CONFIG) and r.request.method=="PUT") as change:
        owner.get_by_text("儲存並套用至網頁版",exact=True).click()
    assert change.value.ok and change.value.json()["settings"]["voice"]=="gleam"
    assert original==owner.request.get(BASE+"/api/admin/config").json()
    page.wait_for_timeout(2400)
    assert page.evaluate("window.localMic?.readyState==='live' && window.channel?.readyState==='open'")
    page.evaluate("window.micBefore = localMic")
    button.click()
    page.wait_for_function("!window.micBefore || (window.micBefore.readyState==='ended' && window.command==='session.close')")
    page.wait_for_load_state("load")
    assert page.evaluate("window.micBefore?.readyState==='ended'")
    button.wait_for()
    button.click()
    page.wait_for_function("window.channel?.readyState==='open'")
    assert json.loads((directory/"settings").read_text())["audio"]["output"]["voice"] == "gleam"
    button.click()
    page.wait_for_function("window.localMic?.readyState==='ended' && window.command==='session.close'")
    assert not errors,errors
    print("PASS server settings sync on next call, no changes to original settings or interruption, clean hang-up",flush=True)
    (directory/"denied").touch()
    button.click()
    page.get_by_text("切換至原有聲線",exact=True).wait_for()
    assert "private provider" not in page.content() and page.evaluate("localMic.readyState==='ended'")
    page.get_by_text("切換至原有聲線",exact=True).click()
    page.locator("[data-nubo-web-call]").wait_for(state="detached")
    assert not [w for w in writes if "/notify/" in w or "/admin/" in w],writes
    (directory/"denied").unlink()
    owner.goto(BASE + "/",wait_until="load")
    owner.locator("[data-nubo-web-call]").wait_for()
    offer = {"sdp":(directory/"answer").read_text(), "settings":{"voice":"fake"}, "model":"wrong"}
    assert owner.request.post(BASE+ENDPOINT,headers=WEB,data=offer).ok
    assert json.loads((directory/"settings").read_text())["audio"]["output"]["voice"] == "gleam"
    settings = owner.request.get(BASE+CONFIG).json()["settings"]
    assert owner.request.put(BASE+CONFIG,data={**settings,"enabled":False},headers=HEADERS).ok
    # Use a fresh local HTTP context. The signed renewal is HTTPS-only.
    again = page_for(browser,room="201")
    rejected = again.request.post(BASE+ENDPOINT,headers=correct,data=offer)
    assert rejected.status==409, (rejected.status,rejected.text()[:100])
    assert owner.request.post(BASE+ENDPOINT,headers=WEB,data=offer).status==409
    again.goto(BASE+"/",wait_until="load")
    again.locator(".nubo-kiosk-orb-action").wait_for()
    again.wait_for_timeout(450)
    assert again.locator("[data-nubo-web-call]").count()==0
    print("PASS provider error recovery, admin web call, client override rejection and disable option",flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "nubo-room-profiles.json").write_text(json.dumps({"rooms": [
            ROOM_PROFILE, {**ROOM_PROFILE, "roomNumber": "202", "enabled": False}]}))
        (root / "mock.cjs").write_text(PROVIDER)
        env = {**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_DATA_DIR": tmp, "OPENAI_API_KEY": "local-only",
               "NUBO_ADMIN_SESSION_SECRET": SECRET, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
               "GOOGLE_CLIENT_ID": "offline", "GOOGLE_CLIENT_SECRET": "offline"}
        server = subprocess.Popen(["node", "-r", str(root / "mock.cjs"), "node_modules/next/dist/bin/next",
                                   "start", "-H", "127.0.0.1", "-p", str(PORT)], env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1", PORT)):
                        break
                time.sleep(.05)
            with sync_playwright() as pw:
                b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                    args=["--no-sandbox", "--mute-audio", "--use-fake-ui-for-media-stream",
                          "--use-fake-device-for-media-stream", "--disable-dev-shm-usage",
                          "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"])
                run(b, root)
                b.close()
        finally:
            server.terminate()
            server.wait()
