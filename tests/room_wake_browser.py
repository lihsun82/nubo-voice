"""Live 202 + real local keyword model. Use WAKE_TEST_WAV for a spoken
'嗨努波' WAV and WAKE_NEGATIVE_WAV for an unrelated sentence. No cloud calls."""
import os, json, tempfile, subprocess, time, socket, base64
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, ROOM_PROFILE, EMAIL, HEADERS, page_for
from room_youtube_browser import FAKE, PLAYER, X1, ANSWER

MIC = """
const sourceMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
window.tracks=[];
window.callAudio=false;
window.addEventListener("nubo-voice-phase",e=>{window.callAudio=!["idle","error"].includes(e.detail.phase)});
navigator.mediaDevices.getUserMedia=async options=>{
  if(!options.audio || window.callAudio) return sourceMic(options);
  if(options.video) throw Error("unexpected video");
  if(window.refuse) throw new DOMException("Microphone blocked","NotAllowedError");
  const ctx=window.testCtx??=new AudioContext({sampleRate:16000});
  await ctx.resume();
  const out=window.testOut=ctx.createMediaStreamDestination();
  tracks.push(out.stream.getAudioTracks()[0]);
  return out.stream;
};
window.say=async data=>{
 const raw=Uint8Array.from(atob(data),s=>s.charCodeAt(0));
 const item=testCtx.createBufferSource();
 item.buffer=await testCtx.decodeAudioData(raw.buffer);
 item.connect(testOut);
 item.start();
};
"""

def run(b,root):
    path=BASE+"/api/room-wake"
    h={"Origin":BASE,"X-Nubo-Voice-Room":"202"}
    for room in [None,"","203"]:
        p=page_for(b,room=room,owner=room is None)
        assert p.request.post(path,headers=h,data={"index":0}).status==403
        p.close()
    owner=page_for(b,owner=True)
    p=page_for(b,room="202")
    p.set_default_timeout(25000)
    assert p.request.post(path,headers={**h,"X-Nubo-Voice-Room":"201"},data={"index":0}).status==403
    assert p.request.post(path,headers={**h,"Origin":"https://invalid.example"},data={"index":0}).status==403
    for invalid in [{"audio":"not-allowed","index":0},{"index":19},{"index":"1"}]:
        assert p.request.post(path,headers=h,data=invalid).status==400
    for index in range(6):
        res=p.request.post(path,headers=h,data={"index":index})
        assert res.ok,(index,res.status)
        assert res.json()["matches"]
    print("PASS all 6 configured phrases, invalid input, cross-room, disabled room, owner and desk isolation")
    peer=b.new_page()
    peer.goto(BASE+"/api/admin/session")
    p.add_init_script(X1+PLAYER+MIC)
    p.context.grant_permissions(["microphone"],origin=BASE)
    errors=[]
    offers=[]
    def answer(route):
        print("RTC offer received")
        assert route.request.headers.get("x-nubo-voice-room")=="202"
        assert p.evaluate("tracks.every(t=>t.readyState==='ended')")
        offers.append(1)
        sdp=peer.evaluate(ANSWER,route.request.post_data_json['sdp'])
        (root/'answer').write_text(sdp)
        route.continue_()
    p.on("pageerror",lambda e:errors.append(str(e)[:118]))
    p.on("console",lambda m:print("WARN",m.text[:148]) if m.type=="error" and "Failed to load resource" not in m.text else None)
    p.route("**/api/web-voice",answer)
    p.goto(BASE+"/?native=android-v12")
    def wait(state):
        try:p.locator('[data-room-wake="'+state+'"]').wait_for()
        except Exception:
            print("state",p.locator('[data-room-wake]').all_inner_texts(),errors,p.evaluate("[tracks.length,micCount,cameraCalls,opened]"))
            raise
    def say(env):
        p.evaluate("wav=>say(wav)",base64.b64encode(Path(os.environ[env]).read_bytes()).decode())
    panel=p.locator("[data-room-wake]")
    btn=panel.locator("button")
    wait("off")
    p.locator("iframe[data-avatar=ready]").wait_for()
    with p.expect_request(lambda r:r.url.endswith("/api/guest-config") and r.headers.get("x-nubo-wake-panel")=="ready"):
        p.bring_to_front()
    assert p.evaluate("tracks.length===0 && micCount===0 && cameraCalls===0")
    if os.getenv("WAKE_CAPTURE"):p.screenshot(path="../wake-off.png")
    btn.click()
    wait("ready")
    if os.getenv("WAKE_CAPTURE"):p.screenshot(path="../wake-ready.png")
    assert p.evaluate("tracks.length===1 && micCount===0 && cameraCalls===0")
    if os.getenv("WAKE_NEGATIVE_WAV"):
        say("WAKE_NEGATIVE_WAV")
        p.wait_for_timeout(3300)
    assert not offers
    print("PASS idle is opt-in, no idle call, camera or cloud audio, actual WebAssembly and AudioWorklet ready")
    phone=p.locator(".nubo-phone-button")
    if os.getenv("WAKE_TEST_WAV"):
        for k in [1,2]:
            say("WAKE_TEST_WAV")
            for i in range(10):
                p.wait_for_timeout(700)
                flags=p.evaluate("[opened,tracks.map(t=>t.readyState),micCount,callAudio,testCtx.state,document.querySelector('[data-room-wake]')?.dataset.roomWake]")
                if flags[0]==k: break
                if i in (3,9): print("wake state",flags,errors)
            assert flags[0]==k,flags
            wait("busy")
            assert len(offers)==k and p.evaluate("tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
            phone.click()
            wait("ready")
            assert p.evaluate("mic.readyState==='ended' && tracks.at(-1).readyState==='live'")
            print("PASS spoken keyword, one call, hangup and automatic re-arm",k)
    yt=p.locator("[data-room-youtube]")
    yt.locator("input").fill("first")
    yt.locator("form button").click()
    wait("media")
    assert p.evaluate("tracks.at(-1).readyState==='ended'")
    yt.get_by_text("停止",exact=True).click()
    wait("ready")
    btn.click()
    wait("off")
    assert p.evaluate("tracks.at(-1).readyState==='ended'")
    p.evaluate("window.refuse=true")
    btn.click()
    wait("denied")
    p.evaluate("window.refuse=false")
    panel.locator('select').select_option(label="有人嗎")
    btn.click()
    wait("ready")
    p.evaluate("window.dispatchEvent(new Event('pagehide'))")
    wait("off")
    assert p.evaluate("tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
    btn.click()
    wait("ready")
    p.evaluate("window.dispatchEvent(new Event('nubo:native-background'))")
    wait("off")
    assert p.evaluate("tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
    print("PASS playback suspension and recovery, opt-out, permission denial, alternate phrase, page exit and native background")
    btn.click()
    wait("ready")
    cfg=BASE+"/api/admin/config"
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakeEnabled":False}).ok
    panel.wait_for(state="detached")
    assert p.request.post(path,headers=h,data={"index":0}).status==403
    assert not errors,errors
    print("PASS live admin kill switch, no camera, no page errors")
    p.close()
    peer.close()
    owner.close()

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE,
            {**ROOM_PROFILE,"roomNumber":"202","musicEnabled":True,"assistantName":"202房 NUBO"},
            {**ROOM_PROFILE,"roomNumber":"203","enabled":False}]}))
        env={**os.environ,"NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
             "GOOGLE_CLIENT_ID":"offline","GOOGLE_CLIENT_SECRET":"offline",
             "NUBO_DESK_V5_ROLLOUT":"1.82V","PORT":str(PORT),"NUBO_BIND_HOST":"127.0.0.1"}
        (root/"stub.cjs").write_text(FAKE)
        env.update(OPENAI_API_KEY="offline",YOUTUBE_API_KEY="offline",NODE_OPTIONS="--require="+str(root/"stub.cjs"))
        server=subprocess.Popen(["node","scripts/start-next.cjs"],env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1",PORT)): break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                  args=["--mute-audio","--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",
                  "--disable-dev-shm-usage","--enable-unsafe-swiftshader","--use-angle=swiftshader",
                  "--autoplay-policy=no-user-gesture-required","--allow-loopback-in-peer-connection",
                  "--disable-features=WebRtcHideLocalIpsWithMdns"])
                try: run(b,root)
                finally: b.close()
        finally:
            server.terminate()
            server.wait(timeout=12)
