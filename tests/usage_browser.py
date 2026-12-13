"""Synthetic paired devices, offline HTTP origin, never touches production rooms."""
import json,os,subprocess,socket,tempfile,time
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE,SECRET,EMAIL,PORT,HEADERS,login,ROOM_PROFILE,page_for

endpoint=BASE+"/api/admin/usage"
events=BASE+"/api/voice-usage"
web={"Origin":BASE,"X-Nubo-Web-App":"1"}
UA="Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36"

def run(b,root):
    owner=page_for(b,owner=True)
    anon=page_for(b)
    assert anon.request.get(endpoint).status==401
    assert anon.request.post(events,data={},headers=web).status==401
    desk=page_for(b)
    login(desk.context,"nubo_guest_device",{"id":"desk-a","room":None})
    assert desk.request.get(endpoint).status==401
    assert desk.request.get(BASE+"/api/guest-config",headers={"X-Nubo-Phase":"idle",
      "User-Agent":"Mozilla/5.0 (Linux; Android 17; CPH2765 Build/BP; wv) NUBO-V25/22.2.3"}).ok
    kiosk=page_for(b)
    login(kiosk.context,"nubo_guest_device",{"id":"desk-b","room":None})
    assert kiosk.request.get(BASE+"/api/guest-config",headers={"User-Agent":UA,"X-Nubo-Phase":"idle",
        "X-Nubo-Model":"D01"}).ok
    devices=[]
    for num in ("201","202"):
        p=b.new_page(user_agent=UA)
        login(p.context,"nubo_guest_device",{"id":"private-test-"+num,"room":num})
        p.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        p.add_init_script("""Object.defineProperty(navigator,'userAgentData',{value:{
          getHighEntropyValues:async keys=>({model:"SM-X210",platformVersion:"15.0.0"})}})""")
        p.goto(BASE)
        devices.append(p)
    one,two=devices
    post=lambda p,event,metric,**extra:p.request.post(events,headers=web,data=dict(event=event*32,metric=metric,**extra))
    assert post(one,"1","food",room="202").status==400
    assert post(one,"2","fun",transcript="never-save").status==400
    assert post(one,"2","constructor").status==400
    assert one.request.post(events,headers={**web,"Origin":"https://other.invalid"},data={}).status==403
    assert post(one,"a","call").ok and post(two,"a","call").ok
    assert post(one,"b","food").ok and post(one,"b","food").ok
    assert post(two,"b","fun").ok and post(desk,"b","stay").ok
    assert post(owner,"c","other").ok
    def read():return owner.request.get(endpoint).json()
    for _ in range(30):
        snapshot=read()
        if len([d for d in snapshot["devices"] if d["model"]=="SM-X210"])==2:break
        time.sleep(.35)
    by_room={d["room"]:d for d in snapshot["devices"] if d["role"]=="room"}
    assert len(by_room)==2 and by_room["201"]["key"]!=by_room["202"]["key"],snapshot["devices"]
    for item in by_room.values():
        assert item["brand"]=="Samsung" and item["model"]=="SM-X210" and item["os"]=="Android 15",item
    assert any(d["brand"]=="OPPO" and "Find N6" in d["model"] and d["role"]=="desk" for d in snapshot["devices"])
    assert any(d["brand"]=="OFD(Display)" and d["model"]=="D01" and d["role"]=="desk" for d in snapshot["devices"])
    assert "private-test" not in json.dumps(snapshot)
    assert b"never-save" not in b"".join(p.read_bytes() for p in root.glob("nubo-usage-v2.sqlite*"))
    assert one.request.post(events,headers={**web,"X-Nubo-Stats":by_room["202"]["key"]},data=dict(event="c"*32,metric="call")).status==409
    cached=owner.request.get(endpoint,headers={"X-Nubo-Revision":snapshot["health"]["revision"]}).json()
    assert cached["unchanged"] and cached["days"]==[] and cached["devices"]
    assert snapshot["months"][0]["counts"]=={"call":2,"food":1,"fun":1,"stay":1}
    assert snapshot["archive"]["calls"]==17
    assert next(d for d in snapshot["days"] if d["room"]=="201")["counts"]=={"call":1,"food":1}
    print("PASS two identical model tablets, desk, rejected cross-room/raw data, auth and dedupe",flush=True)
    owner.goto(BASE+"/admin")
    owner.get_by_role("link",name="裝置與需求分析").click()
    owner.get_by_text("需求分布",exact=True).wait_for()
    assert owner.locator("article strong").all_inner_texts()[1:3]==["2","3"]
    assert "歷史報表" in owner.inner_text("main")
    assert "管理員測試接通" in owner.inner_text("main")
    owner.locator("select").nth(1).select_option(by_room["202"]["key"])
    assert owner.locator("article strong").all_inner_texts()[1:3]==["1","1"]
    assert "歷史報表" not in owner.inner_text("main")
    assert post(two,"e","service").ok
    owner.wait_for_function('document.querySelectorAll("article strong")[2].textContent==="2"',timeout=6000)
    owner.get_by_text("補登設備",exact=True).click()
    owner.get_by_label("設備品牌").fill("測試品牌")
    owner.get_by_role("button",name="儲存設備").click()
    owner.get_by_text("測試品牌 · SM-X210",exact=True).wait_for()
    owner.get_by_text("補登設備",exact=True).click()
    owner.get_by_text("恢復自動辨識",exact=True).click()
    owner.get_by_text("Samsung · SM-X210",exact=True).wait_for()
    owner.get_by_role("button",name="查看全部").click()
    owner.locator("select").first.select_option("room/202")
    assert owner.locator("article strong").all_inner_texts()[1:3]==["1","2"]
    owner.locator("select").first.select_option("hotel")
    owner.locator("select").nth(2).select_option("30")
    assert owner.locator("table").first.locator("tbody tr").count()==30
    for width in [360,390,1024,1280]:
        owner.set_viewport_size({"width":width,"height":860})
        assert owner.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
        if os.getenv("USAGE_CAPTURE") and width in (390,1280):
            owner.screenshot(path=os.environ["USAGE_CAPTURE"]+str(width)+".png",full_page=True)
    assert one.request.patch(endpoint,headers=HEADERS,data={"key":by_room["201"]["key"],"brand":"bad","model":"no"}).status==401
    print("PASS per-room counts, 3s synchronization, manual edit and reset, mobile and desktop fit",flush=True)
if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)
        (folder/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE,{**ROOM_PROFILE,"roomNumber":"202"}]}))
        env={**os.environ,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
             "GOOGLE_CLIENT_ID":"fake","GOOGLE_CLIENT_SECRET":"fake","NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp}
        stamp=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
        env["NUBO_USAGE_BASELINE"]=json.dumps(dict(from_dummy=stamp,to=stamp,calls=17,closed=2,places=3,music=4,lookups=1,lookupErrors=2,weather=2,info=3,orders=2,service=4)).replace("from_dummy","from")
        proc=subprocess.Popen(["node","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",str(PORT)],env=env)
        try:
            for _ in range(160):
                with socket.socket() as c:
                    if not c.connect_ex(("127.0.0.1",PORT)): break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-gpu"])
                run(b,folder)
                b.close()
        finally:
            proc.terminate()
            proc.wait()
