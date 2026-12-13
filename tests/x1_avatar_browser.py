"""Exercise the shipped X1 entry URL, room pairing, WebGL and local WebRTC."""
import os, tempfile, subprocess, time, socket, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, login, ROOM_PROFILE, EMAIL, HEADERS, page_for
from desk_avatar_browser import ANSWER, INIT

ENTRY=BASE+'/?native=android-v12'
X1=INIT+"""
window.NuboNative={setVoicePhase(){return true;}};
window.cameraCalls=0;
const media=navigator.mediaDevices.getUserMedia;
navigator.mediaDevices.getUserMedia=async o=>{
  if(o.video) { cameraCalls++; throw new Error("No native camera permission"); }
  return media(o);
};
"""

def test_x1(b):
    owner=page_for(b,owner=True)
    guest=page_for(b)
    guest.add_init_script(X1)
    avatar=BASE+'/api/desk-avatar/v5'
    cfg=BASE+'/api/guest-config'
    face=BASE+'/api/desk-face/auto-wake'
    for unpaired in (guest,owner):
        assert unpaired.request.get(avatar+'?surface=x1').status==403
        assert not unpaired.request.get(cfg,headers={'X-Nubo-Surface':'x1'}).json().get('x1Avatar')
    guest.goto(ENTRY)
    guest.locator('.nubo-kiosk-orb').wait_for()
    assert not guest.locator('iframe[data-avatar]').count()
    guest.close()
    web=page_for(b,room="202")
    web.set_default_timeout(30000)
    web.add_init_script("""
      window.cameraCalls=0;
      navigator.mediaDevices.getUserMedia=async o=>{ if(o.video) cameraCalls++; throw Error("No camera"); };
    """)
    assert web.request.get(cfg).json()['x1Avatar']['laptop'] is True
    web.goto(BASE+"/")
    web.wait_for_function("document.documentElement.dataset.nuboRoom==='202'",polling=100)
    web.locator('iframe[data-avatar="ready"]').wait_for()
    assert web.evaluate('cameraCalls===0 && !window.NuboNative && document.documentElement.dataset.nuboAvatar==="webgl"')
    assert not web.locator('.nubo-kiosk-orb').count()
    assert web.request.get(face).status==403
    print("PASS 202 in ordinary browser without a native bridge, URL flag or camera")
    if os.getenv("CAPTURE_WEB"): web.screenshot(path=os.getenv("CAPTURE_WEB"),clip={"x":0,"y":0,"width":390,"height":505})
    assert web.request.get(avatar).status==403
    assert web.request.get(avatar+'?surface=x1').status==403
    web.close()
    lite=b.new_page(viewport={"width":800,"height":1280},locale="zh-TW")
    login(lite.context,"nubo_guest_device",{"id":"mock-noGL","room":"202"})
    lite.add_init_script("""
      const real=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...a){
        if(type.startsWith("webgl"))return null;
        return real.call(this,type,...a);
      };
      window.cameraCalls=0;
      navigator.mediaDevices.getUserMedia=async o=>{ if(o.video) cameraCalls++; throw Error("No camera"); };
    """)
    lite.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
    lite.on("pageerror",lambda e:print("canvas page error",str(e)[:165]))
    # Simulate an initial network failure after the profile has been synchronized.
    lite.add_init_script("if(window.top===window)sessionStorage.setItem('nubo_guest_config_seen_v1','2')")
    lite.route("**/api/desk-avatar/v5?surface=x1",lambda r:r.fulfill(status=503),times=1)
    lite.goto(BASE+"/?avatar=orb")
    lite.wait_for_function("document.documentElement.dataset.nuboAvatar==='retry'",polling=100)
    assert lite.locator('.nubo-phone-button').is_visible()
    lite.wait_for_function("document.documentElement.dataset.nuboAvatar==='canvas'",polling=100)
    renderer=next(f for f in lite.frames if 'desk-avatar/v5' in f.url)
    pane=renderer.locator('canvas[data-renderer=canvas]')
    pane.wait_for()
    assert not lite.locator('.nubo-kiosk-orb').count()
    if os.getenv("CAPTURE_LITE"): lite.screenshot(path=os.getenv("CAPTURE_LITE"),clip={"x":0,"y":0,"width":800,"height":736})
    lite.evaluate("""()=>{for(const state of ['loading','done'])window.dispatchEvent(new CustomEvent('nubo:nearby-results',{detail:{state}}))}""")
    renderer.locator('canvas[data-mode=check]').wait_for()
    if os.getenv("CAPTURE_SEAT"): lite.screenshot(path=os.getenv("CAPTURE_SEAT"),clip={"x":0,"y":0,"width":800,"height":736})
    lite.wait_for_timeout(3000)
    assert pane.get_attribute("data-mode")=="check"
    renderer.locator('canvas[data-mode=listen]').wait_for()
    assert lite.evaluate("cameraCalls===0")
    for _ in range(16):
        devices=owner.request.get(BASE+"/api/admin/rooms").json()["devices"]
        if any(d['roomNumber']=='202' and d.get("avatar")=="canvas" for d in devices): break
        lite.wait_for_timeout(500)
    else: raise AssertionError("missing canvas heartbeat")
    lite.close()
    print("PASS 202 first load fails, automatic retry, no WebGL, seated pose, acknowledgement and no camera")
    # A WebView may strip the custom user-agent suffix or delay bridge injection.
    wv=b.new_page(user_agent="Mozilla/5.0 (Linux; Android 14; Test; wv) AppleWebKit/537.36 Chrome/158.0.0.0")
    login(wv.context,"nubo_guest_device",{"id":"mock-wv","room":"201"})
    wv.goto(ENTRY)
    wv.locator('iframe[data-avatar="ready"]').wait_for()
    wv.close()
    print("PASS paired Android WebView with X1 launch URL and delayed bridge")
    disabled=page_for(b,room="203")
    assert disabled.request.get(cfg,headers={'X-Nubo-Surface':'x1'}).status==409
    disabled.close()
    print("PASS unpaired, disabled and URL alone do not activate V5")
    peer=b.new_page()
    peer.goto(BASE+'/api/admin/session')
    page=b.new_page(viewport={"width":800,"height":1280},locale="zh-TW",
        user_agent="Mozilla/5.0 (Linux; Android 14; Test Build/X; wv) AppleWebKit/537.36 Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36 NUBO-Android/12")
    page.set_default_timeout(24000)
    page.context.grant_permissions(['microphone'],origin=BASE)
    page.add_init_script(X1)
    page.on('pageerror',lambda err: print("page error",str(err)[:125]))
    page.on('response',lambda r:print("X1 renderer",r.status) if '/api/desk-avatar/' in r.url else None)
    login(page.context,"nubo_guest_device",{"id":"mock-X1","room":"201"})
    page.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
    def answer(route):
        assert route.request.headers["x-nubo-voice-room"]=="201"
        sdp=peer.evaluate(ANSWER,route.request.post_data_json["sdp"])
        route.fulfill(status=200,content_type="application/sdp",body=sdp)
    page.route("**/api/web-voice",answer)
    page.goto(ENTRY,wait_until="domcontentloaded")
    page.locator('iframe[data-avatar="ready"]').wait_for()
    page.wait_for_function("document.documentElement.dataset.nuboRoom==='201'",polling=100)
    assert not page.locator(".nubo-kiosk-orb").count()
    assert page.request.get(face).status==403
    assert page.evaluate('cameraCalls===0 && micCount===0')
    assert "1.93V" in page.locator(".nubo-release-entry").inner_text()
    if os.getenv("CAPTURE_X1"): page.screenshot(path=os.getenv("CAPTURE_X1"))
    print("PASS X1 room 201, V5 real canvas, no idle camera or mic, no desk permissions")
    newprefs={"mouthSpeed":70,"mouthAmount":90,"laptop":True,"gestures":False}
    assert owner.request.put(BASE+'/api/admin/desk-avatar',headers=HEADERS,data=newprefs).ok
    page.wait_for_function("events.at(-1)?.mouthSpeed===70",polling=100)
    page.locator(".nubo-phone-button").click()
    page.wait_for_function("opened===1 && micCount===1",polling=100)
    peer.wait_for_function("other.connectionState==='connected'",polling=100)
    page.evaluate("say('output','歡迎入住',1000,3000)")
    peer.evaluate("other.getSenders()[0].track.enabled=true")
    page.wait_for_function("events.some(e=>e.level>0 && e.text.includes('歡迎'))",polling=100)
    assert page.evaluate("cameraCalls===0 && document.querySelectorAll('[data-desk-mic]').length===0")
    peer.evaluate("other.getSenders()[0].track.enabled=false")
    page.evaluate("say('input','請查詢',3100,3800)")
    page.evaluate("""()=>{for(const state of ['loading','done'])window.dispatchEvent(new CustomEvent('nubo:nearby-results',{detail:{state}}))}""")
    renderer=next(f for f in page.frames if 'desk-avatar/v5' in f.url)
    renderer.locator('canvas[data-mode="check"]').wait_for()
    page.wait_for_timeout(2500)
    assert renderer.locator('canvas[data-mode="check"]').count()==1
    renderer.locator('canvas[data-mode="listen"]').wait_for()
    page.locator(".nubo-phone-button").click()
    page.wait_for_function("mic.readyState==='ended' && closes===1",polling=100)
    assert page.evaluate("cameraCalls===0")
    print("PASS local room call, settings, output-driven lips, laptop, hang-up, no camera")
    page.locator(".nubo-release-entry").click(click_count=5)
    page.wait_for_url(BASE+"/smart-home")
    page.get_by_role("region",name="客房語音").wait_for()
    print("PASS original X1 five-tap smart home shortcut")
    page.close()
    peer.close()
    assert owner.request.put(face,headers=HEADERS,data={"enabled":False}).ok
    fallback=page_for(b)
    fallback.set_default_timeout(20000)
    login(fallback.context,"nubo_guest_device",{"id":"desk","room":None})
    fallback.add_init_script(X1)
    fallback.goto(ENTRY)
    fallback.locator('iframe[data-avatar=ready]').wait_for()
    assert fallback.evaluate('cameraCalls===0 && micCount===0')
    fallback.evaluate("window.dispatchEvent(new CustomEvent('nubo:voice-level',{detail:{source:'input',level:.7}}))")
    fallback.wait_for_timeout(500)
    assert fallback.evaluate("events.every(e=>!e.level)")
    print("PASS paired X1 desk with wake disabled, no microphone-driven animation")
if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE,
            {**ROOM_PROFILE,"roomNumber":"202","assistantName":"202房 NUBO"},
            {**ROOM_PROFILE,"roomNumber":"203","enabled":False}]}))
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
                try: test_x1(b)
                finally: b.close()
        finally:
            server.terminate()
            server.wait(timeout=12)
