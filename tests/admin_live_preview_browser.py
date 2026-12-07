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
from room_voice_browser import BASE, EMAIL, HEADERS, PORT, SECRET, page_for

ENDPOINT = "/api/admin/live-preview"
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
  if (session.audio.output.voice === "marin") {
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
    anonymous = page_for(browser)
    assert anonymous.request.post(BASE + ENDPOINT, data={}, headers=HEADERS).status == 401
    guest = page_for(browser, room="201")
    assert guest.request.post(BASE + ENDPOINT, data={}, headers=HEADERS).status == 401
    page = page_for(browser, owner=True)
    assert page.request.post(BASE + ENDPOINT, data={}, headers={**HEADERS, "Origin": "https://elsewhere.invalid"}).status == 403
    assert page.request.post(BASE + ENDPOINT, data={"sdp": "v=0\r\nm=audio 9\r\nm=application 9\r\n",
                             "settings": {"voice": "sol", "speed": 1, "perceivedPitch": 0, "brightness": 0,
                                          "cadence": 45}}, headers=HEADERS).status == 400
    print("PASS admin-only access, origin guard and unsupported voice rejection", flush=True)
    native = page_for(browser, owner=True)
    native.add_init_script("window.NuboNative = {}")
    native.goto(LINK)
    native.locator("#voice select").first.wait_for()
    assert not native.locator('#voice option[value="gpt-live-1.1"]').count()
    native.close()
    errors, writes = [], []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("request", lambda req: writes.append(req.url) if req.method != "GET" else None)
    # Negotiate real SDP and media tracks. Simulate the provider event stream
    # independently of the network so this also runs in sandboxes without UDP.
    page.add_init_script("""
        const NativePC = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePC {
          createDataChannel(name) {
            super.createDataChannel(name);
            window.channel = {
              label:name, readyState:"connecting",
              send(data) {
                window.command = JSON.parse(data).type;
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
    page.goto(BASE + "/admin#voice")
    engine = page.locator('#voice select').first
    engine.select_option("openai")
    page.locator("#voice select").nth(1).select_option("cedar")
    engine.select_option("gpt-live-1.1")
    voice = page.get_by_label("試講聲線")
    assert voice.input_value() == "gleam"
    assert "Sol 風格" in voice.inner_text() and "Gleam" in voice.inner_text()
    assert page.get_by_text("儲存聲線", exact=True).count() == 0
    assert page.get_by_text("儲存調音", exact=True).count() == 0
    page.get_by_role("slider", name="語速").press("ArrowRight")
    page.get_by_text("儲存到此瀏覽器", exact=True).click()
    page.get_by_text("返回客房聲線設定", exact=True).click()
    assert engine.input_value() == "openai" and page.locator("#voice select").nth(1).input_value() == "cedar"
    page.goto(LINK)
    page.wait_for_function("document.querySelector('#voice input[type=range]')?.value === '1.01'")
    page.wait_for_function("Math.abs(document.querySelector('#voice').getBoundingClientRect().top)<70")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth && !window.localMic")
    assert not writes and not (directory / "settings").exists()
    if os.environ.get("PREVIEW_SCREENSHOT"):
        page.screenshot(path=os.environ["PREVIEW_SCREENSHOT"])
    print("PASS web menu, deep link, local sliders, no writes or mic on load, no X1 changes", flush=True)

    other = browser.new_page()
    other.goto(BASE + "/api/admin/session")
    def answer(route):
        body = route.request.post_data_json
        if body["settings"]["voice"] == "gleam":
            (directory / "answer").write_text(other.evaluate(ANSWER, body["sdp"]))
        route.continue_()
    page.route("**" + ENDPOINT, answer)
    page.get_by_text("開始試講", exact=True).click()
    page.get_by_text("已連線，請直接說話。", exact=True).wait_for()
    page.wait_for_function("document.querySelector('#voice audio').srcObject?.getAudioTracks()[0].readyState === 'live'")
    settings = json.loads((directory / "settings").read_text())
    assert settings["model"] == "gpt-live-1.1" and settings["audio"] == {"output": {"voice": "gleam"}}
    assert "1.01" in settings["instructions"] and settings["store"] is False
    assert settings["delegation"] == {"type":"client"} and "tools" not in settings
    assert page.evaluate("channel.label") == "oai-events"
    page.get_by_text("停止試講", exact=True).click()
    page.get_by_text("試講已結束。", exact=True).wait_for()
    assert page.evaluate("localMic.readyState === 'ended' && !document.querySelector('#voice audio').srcObject")
    assert page.evaluate("window.command") == "session.close"
    print("PASS WebRTC SDP and audio tracks, simulated start + close events, microphone cleanup", flush=True)
    voice.select_option("marin")
    page.get_by_text("開始試講", exact=True).click()
    page.get_by_text("請確認 OpenAI 專案金鑰與模型權限", exact=False).wait_for()
    assert "private provider" not in page.content() and page.evaluate("localMic.readyState === 'ended'")
    assert writes == [BASE + ENDPOINT] * 2 and not errors, (writes, errors)
    print("PASS safe provider denial, no hidden fallback, no guest settings or notification writes", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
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
