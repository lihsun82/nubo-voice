"""Offline smoke test for the paired desk. Uses Chromium fake camera, a local
WebRTC peer, deterministic face results and the production V5 renderer."""
import os, tempfile, subprocess, time, socket, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, login, ROOM_PROFILE
from web_voice_browser import ANSWER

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
 postMessage({kind,bitmap,t}) {
   if (kind === "init") return setTimeout(()=>this.onmessage({data:{kind:"ready"}}),5);
   if (kind === "frame") {
     bitmap.close();
     const faces=window.faces?[{cx:.5,cy:.45,width:.32,height:.35}]:[];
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
    page.evaluate("faces=true")
    page.wait_for_function("opened===1 && micCount===1")
    page.evaluate("say('output','新寶智慧酒店歡迎您',1200,3500)")
    peer.evaluate("other.getSenders()[0].track.enabled=true")
    page.wait_for_function("events.some(x=>x.mode==='smile'&&x.level>0&&x.text.includes('新寶'))")
    assert page.evaluate("Array.from(document.querySelectorAll('audio')).filter(a=>!!a.srcObject).length===1")
    peer.evaluate("other.getSenders()[0].track.enabled=false")
    page.evaluate("say('input','我要入住',3600,4400)")
    page.wait_for_function("events.at(-1).mode==='listen' && events.at(-1).level===0")
    page.evaluate("say('output','請稍等',4600,5510)")
    peer.evaluate("other.getSenders()[0].track.enabled=true")
    page.wait_for_function("events.some(x=>x.mode==='speak'&&x.level>0&&x.text==='請稍等')")
    peer.evaluate("other.getSenders()[0].track.enabled=false")
    print("PASS face wake, local WebRTC, greeting, listening, timed reply")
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
    page.goto(BASE+"/?avatar=orb")
    page.locator("canvas.nubo-kiosk-orb").wait_for()
    page.wait_for_timeout(600)
    assert page.locator('iframe[data-avatar]').count()==0
    page.route("**/api/desk-avatar/v5",lambda r:r.fulfill(status=503))
    page.goto(BASE+"/")
    page.locator("canvas.nubo-kiosk-orb").wait_for()
    assert page.locator(".nubo-phone-button").is_visible()
    print("PASS rollback URL and unavailable renderer keep control available")

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE]}))
        env={**os.environ,"NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp,"NUBO_ADMIN_SESSION_SECRET":SECRET,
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
