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
    cfg=BASE+"/api/admin/config"
    owner=page_for(b,owner=True)
    previous=owner.request.get(cfg).json()
    assert not previous["roomWakeEnabled"]
    (root/"nubo-guest-config.json").write_text(json.dumps({"revision":10,"roomWakeEnabled":True,"idleSeconds":30}))
    assert not owner.request.get(cfg).json()["roomWakeEnabled"]
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakeEnabled":True}).status==400
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakeEnabled":True,"roomWakePhrase":"unknown","wakeWords":["unknown"]}).ok
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakePhrase":"AAAQQQ","wakeWords":["AAAQQQ"]}).status==400
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakePhrase":"嗨nubo","wakeWords":previous["wakeWords"]}).ok
    for room in [None,"","203"]:
        p=page_for(b,room=room,owner=room is None)
        assert p.request.post(path,headers=h,data={"index":0}).status==403
        p.close()
    p=page_for(b,room="202")
    p.set_default_timeout(25000)
    assert p.request.post(path,headers={**h,"X-Nubo-Voice-Room":"201"},data={"index":0}).status==403
    assert p.request.post(path,headers={**h,"Origin":"https://invalid.example"},data={"index":0}).status==403
    for invalid in [{"audio":"not-allowed","index":0},{"index":19},{"index":"1"}]:
        assert p.request.post(path,headers=h,data=invalid).status==400
    assert p.request.post(path,headers=h,data={"index":0}).status==400
    assert p.request.put(cfg,headers=HEADERS,data={"roomWakeEnabled":False}).status==401
    assert p.request.post(path,headers=h,data={}).json()["phrase"]=="嗨nubo"
    assert owner.request.put(cfg,headers=HEADERS,data={"roomWakeEnabled":False}).ok
    assert p.request.post(path,headers=h,data={}).status==403
    print("PASS legacy migration, admin-only access, wrong origin, disabled rooms and client keyword override rejected")
    owner.goto(BASE+"/admin#wake")
    admin=owner.locator("#wake")
    admin.locator("[data-wake-setting=off]").wait_for()
    toggle=admin.locator("[data-admin-wake-toggle]")
    def change(button):
        with owner.expect_response(lambda r: r.url==cfg and r.request.method=="PUT") as saved:
            button.click()
        assert saved.value.ok,saved.value.status
    if os.getenv("WAKE_CAPTURE"):admin.screenshot(path="../owner190.png")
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
    p.locator("iframe[data-avatar=ready]").wait_for()
    p.wait_for_timeout(800)
    assert panel.count()==0 and not p.get_by_text("開啟語音喚醒").count()
    assert p.evaluate("tracks.length===0 && micCount===0 && cameraCalls===0")
    if os.getenv("WAKE_CAPTURE"):p.screenshot(path="../off190.png")
    p.evaluate("window.sameGuestPage=true")
    change(toggle)
    admin.locator("[data-wake-setting=on]").wait_for()
    wait("ready")
    assert "嗨 NUBO" in panel.inner_text() and not panel.locator("button,select").count()
    assert p.evaluate("window.sameGuestPage")
    if os.getenv("WAKE_CAPTURE"):p.screenshot(path="../ready190.png")
    assert p.evaluate("tracks.length===1 && micCount===0 && cameraCalls===0")
    yt=p.locator("[data-room-youtube]")
    yt.locator("input").fill("first")
    yt.locator("form button").click()
    yt.get_by_text("播放中",exact=True).wait_for()
    wait("ready")
    assert p.evaluate("tracks.at(-1).readyState==='live' && !micCount")
    if os.getenv("WAKE_NEGATIVE_WAV"):
        say("WAKE_NEGATIVE_WAV")
        p.wait_for_timeout(3300)
    assert not offers
    print("PASS owner switch starts room automatically, no idle call, camera or cloud audio, actual WebAssembly and AudioWorklet ready")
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
            yt.get_by_text("已暫停",exact=True).wait_for()
            if k==1:
                change(toggle)
                panel.wait_for(state="detached")
                assert p.evaluate("mic.readyState==='live' && closes===0")
                change(toggle)
                wait("busy")
                assert p.evaluate("mic.readyState==='live' && tracks.every(t=>t.readyState==='ended')")
            # The guest can ask a hotel question before giving the command.
            p.evaluate("""cmd=>{
              const sayPart=(role,delta)=>chan.onmessage({data:JSON.stringify({
                type:"session."+role+"_transcript.delta",delta})});
              sayPart("input","退房時間是幾點？");
              sayPart("output","上午十一點。");
              sayPart("input",cmd);
            }""","音樂繼續播放" if k==1 else "換歌曲")
            if k==1:
                p.wait_for_timeout(1550)
            else:
                yt.get_by_text("Track 22222222222").wait_for()
            peer.evaluate("other.getSenders()[0].track.enabled=true")
            p.locator('.nubo-kiosk-stage[data-phase=speaking]').wait_for(timeout=6000)
            p.wait_for_timeout(650)
            peer.evaluate("other.getSenders()[0].track.enabled=false")
            wait("ready")
            assert p.evaluate("mic.readyState==='ended' && tracks.at(-1).readyState==='live'")
            yt.get_by_text("播放中",exact=True).wait_for()
            assert p.evaluate("!openAtPlay.includes(true)")
            assert p.evaluate("started.at(-1)[0]")==("11111111111" if k==1 else "22222222222")
            print("PASS wake during playback, question and transcript command, mic off before music, re-arm",k)
    admin.locator("select").select_option(label="有人嗎")
    change(admin.get_by_text("儲存待機與喚醒詞",exact=True))
    # Real calls renew the device cookie as Secure. Use the browser's localhost
    # cookie policy, including its same-origin check, after that renewal.
    def room_policy():
        return p.evaluate("""async () => {
            const r=await fetch('/api/room-wake',{method:'POST',headers:
                {'X-Nubo-Voice-Room':'202','Content-Type':'application/json'},body:'{}'});
            return [r.status,(await r.json()).phrase];
        }""")
    result=room_policy()
    assert result==[200,"有人嗎"],result
    p.locator("[data-room-wake=ready]",has_text="有人嗎").wait_for()
    wait("ready")
    assert p.evaluate("window.sameGuestPage && tracks.at(-1).readyState==='live' && tracks.filter(t=>t.readyState==='live').length===1")
    yt.get_by_text("播放中",exact=True).wait_for()
    yt.get_by_text("停止",exact=True).click()
    wait("ready")
    assert "有人嗎" in panel.inner_text()
    print("PASS live owner change while YouTube stays playing, no guest controls")
    p.evaluate("window.dispatchEvent(new Event('pagehide'))")
    wait("off")
    assert p.evaluate("tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
    p.evaluate("window.dispatchEvent(new Event('pageshow'))")
    wait("ready")
    p.evaluate("window.dispatchEvent(new Event('nubo:native-background'))")
    wait("off")
    assert p.evaluate("tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
    p.evaluate("window.refuse=true;window.dispatchEvent(new Event('nubo:native-foreground'))")
    wait("denied")
    p.evaluate("window.refuse=false;window.dispatchEvent(new Event('nubo:native-background'));window.dispatchEvent(new Event('nubo:native-foreground'))")
    wait("ready")
    p.route("**/api/guest-config",lambda route:route.fulfill(status=503,json={}))
    panel.wait_for(state="detached")
    assert p.evaluate("window.sameGuestPage && tracks.every(t=>t.readyState==='ended')")
    p.unroute("**/api/guest-config")
    wait("ready")
    print("PASS stale room setting releases microphone until owner settings can be checked again")
    change(toggle)
    panel.wait_for(state="detached")
    assert p.evaluate("window.sameGuestPage && tracks.every(t=>t.readyState==='ended') && cameraCalls===0")
    assert room_policy()[0]==403
    assert not errors,errors
    print("PASS admin off, mic denial, foreground resume, page and native background, no camera, no page errors")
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
