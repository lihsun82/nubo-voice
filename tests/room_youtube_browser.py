"""Paired 202 playback with the real kiosk, test API responses and local WebRTC.
No external sessions, staff sign-in, real camera, Google or OpenAI keys required."""
import json, os, socket, subprocess, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, ROOM_PROFILE, EMAIL, HEADERS, login, page_for
from desk_avatar_browser import ANSWER
from x1_avatar_browser import X1

FAKE = """
const fs=require("fs"), dir=process.env.NUBO_DATA_DIR, send=global.fetch;
global.fetch=async (input, init)=>{
 const url=new URL(typeof input==="string"?input:input.url);
 if(url.hostname==="127.0.0.1")return send(input,init);
 if(url.hostname==="api.openai.com" && url.pathname==="/v1/live/sessions"){
   const {session}=JSON.parse(init.body);
   fs.writeFileSync(dir+"/tools",JSON.stringify(session.delegation.responses.tools.map(x=>x.name)));
   fs.writeFileSync(dir+"/track",String(session.instructions.includes("本房播放器仍保留上一首歌曲")));
   return Response.json({session:{},transport:{type:"webrtc",sdp:fs.readFileSync(dir+"/answer","utf8")}});
 }
 if(url.hostname!=="www.googleapis.com")throw Error("offline");
 const q=url.searchParams.get("q"), name=q||url.searchParams.get('id');
 if(q==="slow") await new Promise(r=>setTimeout(r,2200));
 if(q==="missing")return Response.json({items:[]});
 if(q?.startsWith("Test 熱門") || name.includes(",")){
  const ids=q?["22222222222","55555555555","66666666666"]:name.split(",");
  return Response.json({items:ids.map(id=>({id:q?{videoId:id}:id,snippet:{title:"Track "+id,channelTitle:"Test"},status:{embeddable:true}}))});
 }
 const id=q?({first:"11111111111",second:"22222222222",blocked:"33333333333",refused:"44444444444"}[q]||"55555555555"):name;
 const snippet={title:"Track "+id,channelTitle:"Test"};
 return Response.json({items:[{id:q?{videoId:id}:id,snippet,status:{embeddable:true}}]});
};
"""
PLAYER = """
window.started=[]; window.openAtPlay=[];window.ytDestroyed=[]; window.YT={Player:class {
 constructor(node,opts){
  this.opts=opts;this.id=opts.videoId;this.sound=false;window.testPlayer=this;
  this.f=document.createElement('iframe');this.f.title="Test player";node.replaceWith(this.f);
  setTimeout(()=>opts.events.onReady({target:this}),15);
 }
 isMuted(){return !this.sound}
 getVolume(){return 67}
 unMute(){this.sound=true}
 playVideo(){
  if(this.id==="33333333333"&&!this.retry){this.retry=true;this.opts.events.onAutoplayBlocked({target:this});return}
  if(this.id==="44444444444"){this.opts.events.onError({target:this,data:101});return}
  openAtPlay.push(window.mic?.readyState==="live");started.push([this.id,this.sound]);this.opts.events.onStateChange({data:1,target:this})
 }
 pauseVideo(){this.opts.events.onStateChange({data:2,target:this})}
 destroy(){ytDestroyed.push(this.id);this.f.remove()}
}};
"""

def run(b,root):
    api=BASE+'/api/room-youtube'
    h={"Origin":BASE,"X-Nubo-Voice-Room":"202"}
    for room in (None,"201","203"):
        p=page_for(b,room=room,owner=room is None)
        assert p.request.post(api,headers={**h,"X-Nubo-Voice-Room":room or "202"},data={"query":"first"}).status==403
        p.close()
    p=page_for(b,room="202")
    p.set_default_timeout(30000)
    for bad in ({"query":" "},{"query":"x"*161},{"query":"first","room":"201"}):
        assert p.request.post(api,headers=h,data=bad).status==400
    for bad in ({"Origin":"https://other.invalid"},{"X-Nubo-Voice-Room":"201"}):
        assert p.request.post(api,headers={**h,**bad},data={"query":"first"}).status==403
    print("PASS disabled music, absent or disabled room, wrong origin, room mismatch and malformed query rejected")
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)[:100]))
    peer=b.new_page()
    peer.goto(BASE+"/api/admin/session")
    p.add_init_script(X1+PLAYER)
    p.context.grant_permissions(["microphone"],origin=BASE)
    def answer(route):
        sdp=peer.evaluate(ANSWER,route.request.post_data_json['sdp'])
        (root/'answer').write_text(sdp)
        route.continue_()
    p.route("**/api/web-voice",answer)
    p.goto(BASE+"/")
    panel=p.locator('section[aria-label=YouTube]')
    panel.wait_for()
    p.locator('iframe[data-avatar=ready]').wait_for()
    assert p.locator(".nubo-kiosk-location").inner_text().startswith("202")
    assert p.evaluate("cameraCalls===0 && micCount===0")
    if os.getenv("YT_CAPTURE"): p.screenshot(path="../yt-mobile.png")
    p.locator(".nubo-phone-button").click()
    p.wait_for_function("opened===1 && micCount===1",polling=100)
    assert {"open_youtube","control_youtube"}<=set(json.loads((root/'tools').read_text()))
    def call(name,args,tag):
        item={"type":"function_call","name":name,"arguments":json.dumps(args),"call_id":tag}
        p.evaluate("item=>chan.onmessage({data:JSON.stringify({type:'response.event',event:{type:'response.output_item.done',item}})})",item)
    phone=p.locator(".nubo-phone-button")
    def connect(n):
        phone.click()
        p.wait_for_function("n=>opened===n && micCount===n && mic.readyState==='live'",arg=n)
    def intro(n):
        peer.evaluate("other.getSenders()[0].track.enabled=true")
        p.locator('.nubo-kiosk-stage[data-phase=speaking]').wait_for(timeout=6500)
        p.evaluate("say('output','接下來為您播放這首歌。')")
        p.wait_for_timeout(800)
        assert p.evaluate("n=>mic.readyState==='live' && closes===n-1 && !openAtPlay.includes(true)",n)
        assert not panel.get_by_text("播放中",exact=True).count()
        peer.evaluate("other.getSenders()[0].track.enabled=false")
        p.wait_for_function("n=>mic.readyState==='ended' && closes===n",arg=n,timeout=4200)
    call("open_youtube",{"query":"first"},"t1")
    call("open_youtube",{"query":"first"},"t1")
    panel.locator("iframe").wait_for()
    assert p.evaluate("started.length===0")
    intro(1)
    panel.get_by_text("播放中",exact=True).wait_for()
    assert p.evaluate("started")==[["11111111111",True]]
    assert panel.locator("iframe").count()==1
    for w,hgt in [(390,844),(1280,800)]:
        p.set_viewport_size({"width":w,"height":hgt})
        size=panel.locator("iframe").bounding_box()
        assert size["width"]>=200 and size["height"]>=200 and size["x"]+size["width"]<=w+1,size
        if os.getenv("YT_CAPTURE") and w>1000:p.screenshot(path="../yt-wide.png")
    print("PASS paired 202 Live session offers playback, repeated call id plays once, unmute requested, mobile and landscape")
    print("PASS voiced introduction plays completely, cloud track and session stop before sound")
    call("open_youtube",{"query":"second"},"late")
    p.wait_for_timeout(450)
    assert p.evaluate("started.length===1 && closes===1")
    p.evaluate("testPlayer.position=67")
    connect(2)
    assert (root/'track').read_text()=="true"
    panel.get_by_text("已暫停",exact=True).wait_for()
    p.evaluate("say('input','請問退房時間？'); say('output','上午十一點。');say('input','音樂繼續');say('input','撥放。')")
    p.wait_for_timeout(1520)
    intro(2)
    assert p.evaluate("testPlayer.position===67 && !ytDestroyed.length")
    panel.get_by_text("播放中",exact=True).wait_for()
    assert p.evaluate("mic.readyState==='ended' && closes===2 && started.length===2")
    print("PASS after a question, exact spoken resume uses the same iframe at 67s even without a tool event")
    connect(3)
    call("control_youtube",{"action":"pause"},"t2")
    panel.get_by_text("已暫停",exact=True).wait_for()
    phone.click()
    p.wait_for_function("closes===3 && mic.readyState==='ended'")
    assert p.evaluate("started.length===2")
    connect(4)
    p.evaluate("say('input','繼續播放音樂')")
    call("control_youtube",{"action":"resume"},"t3")
    intro(4)
    panel.get_by_text("播放中",exact=True).wait_for()
    connect(5)
    p.evaluate("say('input','請問附近有超商嗎？');say('output','有的。');say('input','換成第二首')")
    call("open_youtube",{"query":"second"},"t4")
    panel.get_by_text("Track 22222222222").wait_for()
    panel.locator("iframe").wait_for()
    intro(5)
    panel.get_by_text("播放中",exact=True).wait_for()
    assert p.evaluate("ytDestroyed.includes('11111111111') && started.at(-1)[0]==='22222222222'")
    connect(6)
    p.evaluate("say('input','下一首。')")
    call("control_youtube",{"action":"next"},"t5")
    call("open_youtube",{"query":"下一首"},"duplicate")
    panel.get_by_text("Track 55555555555").wait_for()
    intro(6)
    panel.get_by_text("播放中",exact=True).wait_for()
    assert p.evaluate("started.length===5 && started.at(-1)[0]==='55555555555'")
    connect(7)
    call("open_youtube",{"query":"missing"},"missing")
    panel.get_by_text("找不到可播放的影片，請換個名稱",exact=True).wait_for()
    assert p.evaluate("mic.readyState==='live' && testPlayer.id==='55555555555' && !ytDestroyed.includes(testPlayer.id)")
    print("PASS unspecified next skips original and duplicate commands, failed replacement keeps paused track")
    call("control_youtube",{"action":"stop"},"t6")
    panel.locator('iframe').wait_for(state="detached")
    assert p.evaluate("mic.readyState==='live' && closes===6 && cameraCalls===0 && !openAtPlay.includes(true)")
    print("PASS pause stays paused, resume and replacement auto-close calls, stop cancels playback")
    def type_title(q):
        panel.locator("input").fill(q)
        panel.locator("form button").click()
    type_title("blocked")
    panel.get_by_text("請點播放開啟聲音").wait_for()
    assert panel.locator("a").get_attribute("href")=="https://www.youtube.com/watch?v=33333333333"
    panel.locator('button[type=button]').first.click()
    panel.get_by_text("播放中",exact=True).wait_for()
    type_title("refused")
    link=panel.locator('a')
    link.wait_for()
    assert link.get_attribute("href")=="https://www.youtube.com/watch?v=44444444444"
    p.evaluate("NuboNative.openExternalApp=(url,label)=>{window.openedYT=[url,label];return true}")
    link.click()
    panel.locator('iframe').wait_for(state="detached")
    assert p.evaluate("openedYT")==["https://www.youtube.com/watch?v=44444444444","YouTube"]
    type_title("slow")
    panel.get_by_text("搜尋中…").wait_for()
    panel.get_by_text("停止",exact=True).click()
    p.wait_for_timeout(2500)
    assert not panel.locator("iframe").count()
    assert p.evaluate("cameraCalls===0 && started.at(-1)[0]==='33333333333'")
    assert p.evaluate("mic.readyState==='ended' && closes===7 && !openAtPlay.includes(true)")
    print("PASS manual playback from an active call also releases microphone")
    type_title("first")
    panel.get_by_text("播放中",exact=True).wait_for()
    p.wait_for_function("!!document.querySelector('[data-room-youtube]')")
    with p.expect_request(lambda r: r.url.endswith('/api/guest-config') and r.headers.get("x-nubo-youtube")=="ready"):
        p.bring_to_front()
    def muted(route):
        response=route.fetch()
        route.fulfill(response=response,json={**response.json(),"musicEnabled":False})
    p.route("**/api/guest-config",muted)
    panel.wait_for(state="detached")
    assert p.evaluate("ytDestroyed.at(-1)==='11111111111'")
    p.unroute("**/api/guest-config",muted)
    panel.wait_for()
    type_title("second")
    panel.get_by_text("播放中",exact=True).wait_for()
    p.route("**/api/guest-config",lambda r:r.fulfill(status=409,json={"error":"disabled"}))
    panel.wait_for(state="detached")
    assert p.evaluate("ytDestroyed.at(-1)==='22222222222' && cameraCalls===0")
    print("PASS panel reported, removal during playback, restoring permissions and revoking room pairing")
    assert not errors,errors
    print("PASS blocked autoplay, tap to play, refused embed link and cancellation of in-flight search")
    p.close()
    peer.close()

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
