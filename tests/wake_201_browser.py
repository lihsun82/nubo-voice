"""Local 201 pilot with the shipped detector, synthetic mic and offline WebRTC.
Optional WAKE_201_POSITIVE and WAKE_201_NEGATIVE WAV files stay on the test host.
"""
import os, json, tempfile, subprocess, time, socket, base64
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, ROOM_PROFILE, EMAIL, HEADERS, page_for
from room_youtube_browser import FAKE, PLAYER, X1, ANSWER
from room_wake_browser import MIC

def run(b,root):
    admin=page_for(b,owner=True)
    admin.set_default_timeout(30000)
    url=BASE+"/api/admin/wake-201"
    global_cfg=BASE+"/api/admin/config"
    cfg=BASE+"/api/guest-config"
    start=BASE+"/api/room-wake"
    h={"Origin":BASE,"X-Nubo-Voice-Room":"201","X-Nubo-Wake-Engine":"2"}
    conf={"level":3,"enabled":True}
    assert admin.request.get(url).json()["settings"]==conf
    assert admin.request.get(url).json()["blocked"]
    assert admin.request.put(url,headers={**HEADERS,"Origin":"https://invalid.example"},data=conf).status==403
    for arg in [0,6,1.5,"4",None]:
        assert admin.request.put(url,headers=HEADERS,data={**conf,"level":arg}).status==400
    assert admin.request.put(url,headers=HEADERS,data={**conf,"room":"202"}).status==400
    p=page_for(b,room="201")
    p.set_default_timeout(35000)
    assert p.request.get(url).status==401
    assert p.request.put(url,headers=HEADERS,data=conf).status==401
    assert p.request.post(start,headers=h,data={}).status==403
    assert admin.request.put(global_cfg,headers=HEADERS,data={"roomWakeEnabled":True,"roomWakePhrase":"ok nubo","wakeWords":["ok nubo","嗨nubo"]}).ok
    before=admin.request.get(global_cfg).json()
    original=p.request.post(start,headers={**h,"X-Nubo-Wake-Engine":"1"},data={}).json()
    assert "level" not in original and len(original["matches"])==7
    assert p.request.post(start,headers=h,data={"level":5}).status==400
    allowed=p.request.post(start,headers=h,data={}).json()
    assert allowed["level"]==3 and len(allowed["matches"])>=31
    assert ["OW1","K","EY1","n","ú","b","ǎo"] in allowed["matches"]
    assert all(len(phones)>=6 for phones in allowed["matches"])
    assert p.request.get(cfg).json()["wake201"]==3
    for room in ("202","203","",None):
        other=page_for(b,room=room,owner=room is None)
        assert "wake201" not in other.request.get(cfg,headers={"X-Nubo-Wake-Health":"3.ready"}).json()
        assert other.request.post(start,headers=h,data={}).status==403
        if room=="202":
            assert other.request.post(start,headers={**h,"X-Nubo-Voice-Room":room},data={}).json()==original
        other.close()
    assert not admin.request.get(url).json()["devices"]
    print("PASS exact signed 201, gate, auth, policy validation, untouched legacy 202, disabled 203 and desk")
    admin.goto(BASE+"/admin#wake")
    card=admin.locator("[data-pilot-panel]")
    card.wait_for(timeout=20000)
    admin.set_viewport_size({"width":360,"height":820})
    card.scroll_into_view_if_needed()
    assert "NUBO Wake Engine 2.1" in card.inner_text()
    assert card.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    p.add_init_script(X1+PLAYER+MIC+"""
      const q=navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query=(opt)=>opt.name==='microphone' ? Promise.resolve({state:"prompt"}) : q(opt);
    """)
    p.context.grant_permissions(["microphone"],origin=BASE)
    errors=[];offers=[]; modes=[];levels=[]
    def observe(req):
        if req.url==BASE+"/api/voice-usage" and req.method=="POST" and req.post_data_json.get("metric")=="call":
            modes.append(req.headers.get("x-nubo-201-connected"))
        if req.url==cfg:
            levels.append(req.headers.get("x-nubo-wake-health",""))
    p.on("request",observe)
    p.on("pageerror",lambda e: errors.append(str(e)[:150]))
    peer=b.new_page()
    peer.goto(BASE+"/api/admin/session")
    def answer(route):
        assert route.request.headers.get("x-nubo-voice-room")=="201"
        assert p.evaluate("tracks.every(t=>t.readyState==='ended')")
        offers.append(1)
        sdp=peer.evaluate(ANSWER,route.request.post_data_json["sdp"])
        (root/"answer").write_text(sdp)
        route.continue_()
    p.route("**/api/web-voice",answer)
    # Stand in for the separately encrypted renderer. No production key in offline tests.
    p.route("**/api/desk-avatar/v5*",lambda r:r.fulfill(content_type="text/html",body="<script>window.onmessage=e=>e.ports[0].postMessage('ready')</script>"))
    p.bring_to_front()
    p.goto(BASE+"/?native=android-v25")
    panel=p.locator("[data-wake-201]")
    def wait(state):
        try:
            p.wait_for_function("s=>document.querySelector('[data-wake-201]')?.dataset.roomWake===s",arg=state,polling=120)
        except Exception:
            print("Expected",state,panel.all_inner_texts(),errors,p.evaluate("tracks.map(t=>t.readyState)"))
            raise
    def play(var):
        p.evaluate("wav=>say(wav)",base64.b64encode(Path(os.environ[var]).read_bytes()).decode())
    def signal():
        p.evaluate("""()=>{
          const g=testCtx.createGain();g.gain.value=.001;
          const o=testCtx.createOscillator();o.connect(g).connect(testOut);o.start();o.stop(testCtx.currentTime+.3)
        }""")
    def activate():
        wait("denied")
        panel.locator("button").click()
        p.wait_for_function("tracks.length>=2 && tracks.at(-1).readyState==='live'",polling=100)
    wait("denied")
    p.wait_for_timeout(950)
    assert p.evaluate("tracks.length===0 && !cameraCalls")
    p.evaluate("window.originalPage=true")
    activate()
    print("checking muted input")
    wait("silent")
    signal()
    wait("ready")
    assert panel.get_attribute("data-wake-201")=="3"
    assert p.evaluate("!opened && !cameraCalls")
    print("PASS 201 first grant, silent input detected, local processing resumed")
    for level in (1,2,4,3,5):
        card.get_by_role("button",name=["極低","低","標準","高","極高"][level-1],exact=True).evaluate("el=>el.click()")
        admin.wait_for_function("()=>!document.querySelector('[data-pilot-panel] button[class*=apply]').disabled",polling=100)
        with admin.expect_response(lambda r:r.url==url and r.request.method=="PUT") as saved:
            card.get_by_text("儲存 201 房靈敏度",exact=True).evaluate("el=>el.click()")
        assert saved.value.ok
        print("saved level",level)
        p.wait_for_function("n=>document.querySelector('[data-wake-201]')?.getAttribute('data-wake-201')===String(n) && tracks.at(-1).readyState==='live'",arg=level,polling=100)
        signal()
        wait("ready")
        assert p.evaluate("originalPage && tracks.filter(v=>v.readyState==='live').length===1 && !cameraCalls")
        assert p.request.post(start,headers=h,data={}).json()["level"]==level
    assert before==admin.evaluate("async u=>(await fetch(u,{cache:'no-store'})).json()",global_cfg)
    print("PASS all 5 sensitivity settings applied live, 1 microphone, unchanged global config")
    if os.getenv("WAKE_201_NEGATIVE"):
        play("WAKE_201_NEGATIVE")
        p.wait_for_timeout(10800)
        assert not offers
        print("PASS negative audio no calls")
    signal()
    card.scroll_into_view_if_needed()
    card.locator("[data-pilot-status]",has_text="本機辨識待命中").wait_for(timeout=15000)
    card.locator("[data-wake-meter]").wait_for(timeout=15000)
    samples=admin.request.get(url).json()["devices"]
    assert any(v.get("engine")=="2.1" and v.get("level")==5 for v in samples), samples
    assert any(".ready.v21." in v for v in levels),levels[-6:]
    assert card.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    print("PASS 2.1 standby meter on 360px dashboard, round trip and applied level 5")
    if os.getenv("WAKE_201_CAPTURE"):
        admin.bring_to_front()
        card.screenshot(path=os.environ["WAKE_201_CAPTURE"],animations="disabled")
        p.bring_to_front()
    if os.getenv("WAKE_201_POSITIVE"):
        play("WAKE_201_POSITIVE")
        p.wait_for_function("opened===1",timeout=26000,polling=120)
        wait("busy")
        assert len(offers)==1 and p.evaluate("!cameraCalls && tracks.every(t=>t.readyState==='ended')")
        assert admin.request.put(url,headers=HEADERS,data={**conf,"level":4}).ok
        p.locator('[data-wake-201="4"][data-room-wake="busy"]').wait_for()
        assert p.evaluate("originalPage && !closes && mic.readyState==='live'")
        p.locator(".nubo-phone-button").click()
        p.wait_for_function("closes===1 && tracks.at(-1).readyState==='live'")
        signal()
        wait("ready")
        assert len(offers)==1
        print("PASS actual keyword model to one local WebRTC call, mid-call adjustment and hangup rearm")
        def counts(voice,button):
            for _ in range(40):
                c=admin.evaluate("async u=>(await fetch(u,{cache:'no-store'})).json()",url)["connections"]
                if c and (c["voice"],c["button"])==(voice,button): return
                p.wait_for_timeout(125)
            raise AssertionError((c,modes))
        counts(1,0)
        p.locator(".nubo-phone-button").click()
        p.wait_for_function("opened===2",timeout=30000,polling=120)
        wait("busy")
        counts(1,1)
        assert modes==["voice","button"],modes
        p.locator(".nubo-phone-button").click()
        p.wait_for_function("closes===2 && tracks.at(-1).readyState==='live'",polling=100)
        signal()
        wait("ready")
        assert len(offers)==2
        assert all(not v.startswith(("5.busy.v21.","4.busy.v21.")) for v in levels)
        print("PASS signed voice and manual button each counted once on connected, no duplicate")

    p.evaluate("window.dispatchEvent(new Event('nubo:native-background'))")
    wait("off")
    assert p.evaluate("tracks.every(t=>t.readyState==='ended')")
    p.evaluate("window.dispatchEvent(new Event('nubo:native-foreground'))")
    p.wait_for_function("tracks.at(-1).readyState==='live'")
    signal()
    wait("ready")
    with admin.expect_response(lambda r:r.url==url and r.request.method=="PUT") as reverted:
        card.get_by_text("201 房切回原版",exact=True).evaluate("el=>el.click()")
    assert reverted.value.ok and not reverted.value.json()["settings"]["enabled"]
    panel.wait_for(state="detached")
    # The voice API renews a short-lived signed pairing as a Secure cookie.
    # Check the updated session in Chromium itself. APIRequestContext omits
    # Secure cookies on HTTP loopback, even though Chromium accepts them.
    back=p.evaluate("""async url=>{
        const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',
          'X-Nubo-Voice-Room':'201','X-Nubo-Wake-Engine':'2'},body:'{}'});
        return [r.status,await r.json()];
    }""",start)
    assert back==[200,original],(back[0],back[1].get('level'),len(back[1].get('matches',[])))
    reverted_cfg=p.evaluate("async url=>(await fetch(url)).json()",cfg)
    assert reverted_cfg.get("room",{}).get("roomNumber")=="201" and "wake201" not in reverted_cfg
    assert before==admin.evaluate("async u=>(await fetch(u,{cache:'no-store'})).json()",global_cfg)
    assert not errors,errors
    print("PASS foreground resume, pilot rollback, no global edits or browser errors")
    p.close();peer.close();admin.close()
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
