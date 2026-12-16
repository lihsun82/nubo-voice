"""Offline smoke test for the paired desk. Uses Chromium fake camera, a local
WebRTC peer, deterministic face results and the production V5 renderer."""
import os, tempfile, subprocess, time, socket, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, login, ROOM_PROFILE, EMAIL, HEADERS, page_for
from web_voice_browser import ANSWER

# Chromium's fake microphone beeps intermittently. Use a continuous remote
# tone while unmuted so the instant-answer test has a deterministic onset.
ANSWER=ANSWER.replace("const mic = await navigator.mediaDevices.getUserMedia({audio:true});", """
  const ctx=window.remoteContext=new AudioContext();
  await ctx.resume();
  const dest=ctx.createMediaStreamDestination();
  const oscillator=ctx.createOscillator(),gain=ctx.createGain();
  gain.gain.value=.16;
  oscillator.connect(gain).connect(dest);
  oscillator.start();
  const mic=dest.stream;
""")

INIT = """
window.faces = false;
window.opened = 0;
window.closes = 0;
window.micCount = 0;
window.events = [];
const send = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function(x,...args) {
 if (x?.mode && typeof x?.level === "number") window.events.push(x);
 return send.call(this,x,...args);
};
const worker = window.Worker;
window.Worker = class {
 constructor(url, ...rest) {
   if (!String(url).includes("wake-worker")) return new worker(url,...rest);
 }
 postMessage({kind,bitmap,t,mouth}) {
   if (kind === "init") return setTimeout(()=>this.onmessage({data:{kind:"ready"}}),5);
   if (kind === "frame") {
     bitmap.close();
     const faces=window.faces?[{cx:.5+.02*Math.sin(t/250),cy:.45,width:.32,height:.35,...(mouth?{gap:.02}:{})}]:[];
     if (!window.faces && window.departed && !window.emptyStart) window.emptyStart=performance.now();
     this.onmessage({data:{kind:"frame",faces,t}});
   }
 }
 terminate(){}
};
const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async opts => {
  const stream = await gum(opts);
  if(opts.audio) { window.mic=stream.getAudioTracks()[0]; window.micCount++; }
  return stream;
};
const PC=window.RTCPeerConnection;
window.RTCPeerConnection=class extends PC {
  createDataChannel(label) {
    super.createDataChannel(label);
    return window.chan={readyState:"connecting",close(){this.readyState="closed";},send(data) {
       if (JSON.parse(data).type === "session.close") {
         window.closes++; window.closeMs=performance.now();
         this.onmessage({data:JSON.stringify({type:"session.closed"})});
       }
    }};
  }
  async setRemoteDescription(answer) {
    await super.setRemoteDescription(answer);
    window.opened++; window.chan.readyState="open";
    window.chan.onmessage({data:JSON.stringify({type:"session.started"})});
  }
};
window.say=(role,delta,start_ms,end_ms)=>window.chan.onmessage({data:JSON.stringify({
   type:"session."+role+"_transcript.delta",delta,start_ms,end_ms})});
"""

def test_desk(b):
    peer = b.new_page()
    peer.goto(BASE+"/api/admin/session")
    guest = b.new_page()
    endpoint=BASE+"/api/desk-avatar/v5"
    assert guest.request.get(endpoint).status==403
    login(guest.context,"nubo_guest_device",{"id":"mock-room","room":"201"})
    assert guest.request.get(endpoint).status==403
    guest.close()
    page=b.new_page(viewport={"width":1280,"height":800},locale="zh-TW")
    page.context.grant_permissions(["camera","microphone"],origin=BASE)
    page.set_default_timeout(16000)
    page.on('pageerror',lambda err:print("page error",str(err)[:200]))
    page.on('console',lambda msg:print(msg.type,msg.text[:170]) if msg.type in ('warning','error') else None)
    page.on('response',lambda r:print("frame response",r.status) if "desk-avatar" in r.url else None)
    login(page.context,"nubo_guest_device",{"id":"mock-desk","room":None})
    page.add_init_script(INIT)
    page.route("**/*",lambda route:route.continue_() if route.request.url.startswith(BASE+"/") else route.abort())
    def answer(route):
        offer=route.request.post_data_json
        assert set(offer)=={"sdp","language"}
        sdp=peer.evaluate(ANSWER,offer["sdp"])
        route.fulfill(status=200,content_type="application/sdp",body=sdp)
    page.route("**/api/web-voice",answer)
    page.goto(BASE+"/",wait_until="domcontentloaded")
    page.locator('iframe[data-avatar="ready"]').wait_for()
    assert page.locator(".nubo-kiosk-orb").count()==0
    assert page.evaluate('micCount===0')
    ctl=page.locator(".nubo-phone-button")
    assert ctl.is_visible()
    assert page.locator('iframe[data-avatar="ready"]').evaluate("(node)=>getComputedStyle(node).colorScheme")=="normal"
    renderer=next(f for f in page.frames if "/api/desk-avatar/v5" in f.url)
    assert renderer.evaluate("""() => {
      const plan=trajectory(score("新寶入住",1.2));
      const shapes=plan.units.map(u=>{
        const p=frame("speak",0,0,.5,0);
        talkingPose(p,plan,(u.from+u.to)*.5,1);
        return [p.E[3],p.V[0],p.V[1]];
      });
      return plan.units.length===4 && shapes[0][1]>.4 && shapes[3][2]>.5;
    }""")
    if os.getenv("DESK_CAPTURE"):
        page.screenshot(path=os.getenv("DESK_CAPTURE"))
    print("PASS paired-only, V5 WebGL frame, call button present, mic closed")
    admin_url=BASE+"/api/admin/desk-avatar"
    staff_browser=b.browser_type.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--disable-dev-shm-usage"])
    owner=page_for(staff_browser,owner=True)
    owner.set_default_timeout(20000)
    defaults={"mouthSpeed":80,"mouthAmount":100,"laptop":True,"gestures":True}
    assert page.request.get(admin_url).status==401
    assert page.request.put(admin_url,headers=HEADERS,data=defaults).status==401
    assert owner.request.get(admin_url).json()==defaults
    assert owner.request.put(admin_url,data=defaults).status==403
    assert owner.request.put(admin_url,headers=HEADERS,data={**defaults,"mouthSpeed":150}).status==400
    owner.set_viewport_size({"width":390,"height":844})
    owner.goto(BASE+"/admin#desk-avatar",wait_until="domcontentloaded")
    card=owner.locator("#desk-avatar")
    speed=card.get_by_role("slider",name="嘴型開合速度")
    speed.wait_for()
    owner.wait_for_function("!!document.querySelector('#desk-avatar input:not(:disabled)')",polling=100)
    assert speed.input_value()=="80"
    card.evaluate("node=>node.scrollIntoView()")
    if os.getenv("DESK_ADMIN_CAPTURE"): owner.screenshot(path=os.getenv("DESK_ADMIN_CAPTURE"))
    speed.press("ArrowLeft")
    card.get_by_role("slider",name="張嘴幅度").press("ArrowLeft")
    card.get_by_role("checkbox",name="查詢時坐下使用筆電").uncheck(force=True)
    card.get_by_role("checkbox",name="迎賓與解說時搭配手勢").uncheck(force=True)
    card.get_by_role("button",name="儲存顯示設定").click()
    card.get_by_text("已儲存，連線中的裝置",exact=False).wait_for()
    assert owner.request.get(admin_url).json()=={"mouthSpeed":75,"mouthAmount":95,"gestures":False,"laptop":False}
    page.wait_for_function("events.at(-1).mouthSpeed===75 && events.at(-1).mouthAmount===95 && !events.at(-1).gestures")
    page.route("**/api/places/search",lambda r:r.fulfill(json={"ok":True,"results":[]}))
    page.locator(".nubo-kiosk-dock a").last.click()
    page.wait_for_timeout(500)
    assert not page.evaluate("events.some(x=>x.mode==='check')")
    card.get_by_role("button",name="還原預設值").click()
    card.get_by_role("button",name="儲存顯示設定").click()
    card.get_by_text("已儲存，連線中的裝置",exact=False).wait_for()
    page.wait_for_function("events.at(-1).mouthSpeed===80 && events.at(-1).gestures")
    assert owner.request.get(admin_url).json()==defaults
    staff_browser.close()
    print("PASS admin-only validation, mobile settings UI, saved values, live sync, laptop disabled and reset")
    renderer.evaluate("""() => {
      window.shots=[];
      const gl=canvas.getContext("webgl"),program=gl.getParameter(gl.CURRENT_PROGRAM);
      const lips=gl.getUniformLocation(program,"E");
      window.deskLips=[];
      const native=gl.drawElements.bind(gl);
      gl.drawElements=(...args)=>{
        // Timestamp the first drawing command. A MutationObserver fires only
        // after the whole (potentially slow software-rendered) frame completes.
        const mode=canvas.dataset.mode;
        if (shots.at(-1)?.[0]!==mode) shots.push([mode,performance.now()]);
        if(mode==="check") deskLips.push(gl.getUniform(program,lips)[3]);
        return native(...args);
      };
    }""")
    def duration():
        changes=renderer.evaluate("shots")
        first=next(i for i,shot in enumerate(changes) if shot[0]=="check")
        ms=changes[first+1][1]-changes[first][1]
        assert sum(1 for shot in changes if shot[0]=="check")==1,changes
        assert 3980<=ms<=4600,changes  # allow software-renderer scheduling jitter
        return round(ms)
    page.locator(".nubo-kiosk-dock a").last.click()
    renderer.locator('canvas[data-mode="check"]').wait_for()
    assert page.evaluate("micCount===0")
    renderer.locator('canvas[data-mode="listen"]').wait_for()
    print("PASS instant touch query held laptop (ms)",duration())
    page.evaluate("faces=true")
    page.wait_for_function("opened===1 && micCount===1")
    page.evaluate("say('output','新寶智慧酒店歡迎您',1200,3500)")
    peer.evaluate("other.getSenders()[0].track.enabled=true")
    page.wait_for_function("events.some(x=>x.mode==='smile'&&x.level>0&&x.text.includes('新寶'))")
    assert page.evaluate("Array.from(document.querySelectorAll('audio')).filter(a=>!!a.srcObject).length===1")
    peer.evaluate("other.getSenders()[0].track.enabled=false")
    page.evaluate("say('input','我要入住',3600,4400)")
    page.wait_for_function("events.at(-1).mode==='listen' && events.at(-1).level===0")
    def invoke(name,args):
        page.evaluate("""item=>chan.onmessage({data:JSON.stringify({type:'response.event',
          event:{type:'response.output_item.done',item}})})""",
          {"type":"function_call","call_id":"lookup-"+name,"name":name,"arguments":json.dumps(args)})
    pending=[]
    page.route("**/api/places/search",lambda r:pending.append(r))
    renderer.evaluate("shots.length=0;deskLips.length=0")
    invoke("search_nearby",{"query":"一中商圈美食"})
    renderer.locator('canvas[data-mode="check"]').wait_for()
    assert page.locator(".nubo-kiosk-stage").get_attribute("data-phase")=="thinking"
    assert len(pending)==1
    pending[0].fulfill(json={"ok":True,"results":[{"name":"測試餐廳","distanceMeters":200}]})
    page.evaluate("say('output','請稍等',4600,5510)")
    peer.evaluate("other.getSenders()[0].track.enabled=true")
    page.wait_for_function("events.some(x=>x.mode==='check'&&x.level>0&&x.text==='請稍等')")
    page.locator(".nubo-nearby-results li").first.wait_for()
    # Frame.wait_for_function uses eval, forbidden by the isolated renderer CSP.
    for _ in range(30):
        if renderer.evaluate("deskLips.some(x=>x>.03)"): break
        page.wait_for_timeout(60)
    assert renderer.evaluate("deskLips.some(x=>x>.03)")
    if os.getenv("DESK_CHECK_CAPTURE"):
        page.screenshot(path=os.getenv("DESK_CHECK_CAPTURE"),clip=page.locator(".nubo-kiosk-stage").bounding_box())
    renderer.locator('canvas[data-mode="speak"]').wait_for()
    print("PASS early reply with seated mouth movement, laptop duration (ms)",duration())
    peer.evaluate("other.getSenders()[0].track.enabled=false")
    renderer.locator('canvas[data-mode="listen"]').wait_for()
    invoke("get_guest_guide",{"topic":"technology"})
    renderer.locator('canvas[data-mode="check"]').wait_for()
    page.evaluate("say('input','我再想一下',6000,6900)")
    renderer.locator('canvas[data-mode="listen"]').wait_for()
    assert page.evaluate("opened===1 && micCount===1")
    print("PASS face wake, local WebRTC, map and touch lookup, desk shot, simultaneous speech and interruption")
    page.evaluate("faces=false")
    page.wait_for_timeout(1200)
    page.evaluate("faces=true")
    page.wait_for_timeout(950)
    assert page.evaluate("mic.readyState==='live' && opened===1 && closes===0")
    page.evaluate("faces=false;departed=true")
    page.wait_for_function("closes===1 && mic.readyState==='ended'")
    elapsed=page.evaluate("closeMs-emptyStart")
    assert 5990<=elapsed<6800,elapsed
    page.wait_for_function("events.at(-1).level===0 && events.at(-1).mode==='listen'")
    print("PASS return cancels absence, mic stopped after",round(elapsed),"ms, calls",page.evaluate("opened"))
    # Even an old shortcut and a failed load must respect the saved human mode.
    page.route("**/api/desk-avatar/v5",lambda r:r.fulfill(status=503),times=1)
    page.goto(BASE+"/?avatar=orb")
    page.wait_for_function("document.documentElement.dataset.nuboAvatar==='retry'",timeout=21000)
    assert not page.locator("canvas.nubo-kiosk-orb").count()
    assert page.locator(".nubo-phone-button").is_visible()
    page.locator('iframe[data-avatar=ready]').wait_for()
    print("PASS old URL, first renderer request fails, voice control retained and human restored")

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE]}))
        env={**os.environ,"NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
             "GOOGLE_CLIENT_ID":"offline","GOOGLE_CLIENT_SECRET":"offline",
             "NUBO_DESK_V5_ROLLOUT":"1.82V","PORT":str(PORT),"NUBO_BIND_HOST":"127.0.0.1"}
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
                try: test_desk(b)
                finally: b.close()
        finally:
            server.terminate()
            server.wait(timeout=12)
