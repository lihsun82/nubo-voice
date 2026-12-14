"""Offline Next.js delivery test. Only a loopback LINE relay accepts notices."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, EMAIL, HEADERS, PORT, ROOM_PROFILE, SECRET, page_for

RELAY = r"""
const fs = require("node:fs");
const send = global.fetch;
global.fetch = async (url, init) => {
  const target = String(url.url ?? url);
  if (target === "http://127.0.0.1:1/mock") {
    if(init.headers.Authorization !== "Bearer local-only") throw Error("bad local token");
    const dir = process.env.NUBO_DATA_DIR;
    fs.appendFileSync(dir+"/calls",init.body+"\n");
    await new Promise(resolve=>setTimeout(resolve,100));
    if (fs.existsSync(dir+"/deny")) return Response.json({ok:true,sent:false,succeeded:0});
    return Response.json({ok:true,sent:true,succeeded:1});
  }
  if (target.startsWith("http://127.0.0.1:")) return send(url,init);
  throw Error("Offline test");
};
"""
ARRIVAL="/api/notify/arrival-intent"
SERVICE="/api/notify/guest-service"
BOOK=dict(kind="booking",source="staff_request_v1",via="voice",callId="example-session",guestLanguage="zh")
NEED=dict(BOOK,kind="amenity",room="555",items=[dict(name="毛巾",amount=2)])

def run(browser,root):
    def notices():
        return [json.loads(line)["text"] for line in (root/"calls").read_text().splitlines()]
    def post(page,body,headers=HEADERS):
        path=SERVICE if body["kind"]=="amenity" else ARRIVAL
        return page.request.post(BASE+path,data=body,headers=headers)
    anon=page_for(browser)
    admin=page_for(browser,owner=True)
    desk=page_for(browser,room="")
    room=page_for(browser,room="201")
    other=page_for(browser,room="301")
    disabled=page_for(browser,room="202")
    assert post(anon,BOOK).status==401
    assert post(disabled,NEED).status==403
    assert post(room,BOOK,{"Origin":"https://invalid.example"}).status==403
    assert post(room,dict(NEED,items=[dict(name="任意訊息")])).status==400
    assert post(room,dict(NEED,items=[dict(name="毛巾",amount=-1)])).status==400
    assert room.request.get(BASE+ARRIVAL).status==401
    assert not (root/"calls").exists()
    print("PASS device authentication, admin-only receipts, disabled rooms and item validation",flush=True)
    room.goto(BASE+"/")
    def burst(request):
        return room.evaluate("""body=>Promise.all(Array.from({length:6},async()=> {
          const response=await fetch('/api/notify/guest-service',{method:'POST',
             headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
          return [response.status,await response.json()];
        }))""",request)
    replies=burst(dict(NEED,transcript="private-words",contact="private-contact"))
    assert all(s==200 and r["ok"] for s,r in replies),replies
    assert sum(r["sent"] for s,r in replies)==1
    assert len(notices())==1 and "毛巾 × 2" in notices()[0] and "201 房" in notices()[0]
    assert "555" not in notices()[0] and "private" not in notices()[0]
    assert post(room,dict(NEED,via="audio",callId="secondary-audio")).json()["duplicate"]
    assert post(room,dict(NEED,items=[*NEED["items"],{"name":"牙刷"}])).json()["sent"]
    assert len(notices())==2 and "牙刷" in notices()[1] and "毛巾" not in notices()[1]
    assert post(other,NEED).json()["sent"] and "301 房" in notices()[-1]
    assert post(desk,NEED).json()["sent"] and "555（待核對）" in notices()[-1]
    print("PASS one delivery per concurrent burst, signed rooms, extra supplies and spoken room warnings",flush=True)
    assert post(desk,BOOK).json()["sent"]
    assert post(desk,BOOK).json()["duplicate"]
    assert post(desk,dict(BOOK,callId="another-guest")).json()["sent"]
    assert post(desk,dict(BOOK,kind="checkin")).json()["sent"]
    assert post(desk,dict(BOOK,kind="assistance",via="button")).json()["duplicate"]
    assert "辦理入住" in notices()[-1] and "訂房需求" in notices()[-2]
    (root/"deny").touch()
    water=dict(NEED,items=[dict(name="礦泉水",amount=1)])
    size=len(notices())
    failed=burst(water)
    assert all(s==502 and not r["sent"] and not r["ok"] for s,r in failed)
    assert len(notices())==size+1
    def states():
        return {r["kind"]:r.get("state") for r in admin.request.get(BASE+ARRIVAL).json()["staff"]}
    assert states()["amenity"]=="failed"
    (root/"deny").unlink()
    assert post(room,water).json()["sent"] and states()["amenity"]=="accepted"
    assert states()["booking"]=="accepted" and states()["checkin"]=="accepted"
    print("PASS distinct callers, separate arrival types, failure visibility and recovery",flush=True)
    admin.goto(BASE+"/admin#notifications")
    admin.locator("#notifications").get_by_text("LINE 通知服務已受理",exact=False).first.wait_for()
    assert all(t in admin.locator("#notifications").inner_text() for t in ["訂房需求","備品需求","辦理入住"])
    room.context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
    room.evaluate("document.addEventListener('click',e=>e.preventDefault(),true)")
    shortcut=room.locator("[data-staff-request='checkin']")
    shortcut.wait_for()
    for first in [True,False]:
        with room.expect_response(lambda r:r.url.endswith(ARRIVAL)) as result:
            shortcut.click()
        assert result.value.json()["sent"]==first
    assert "辦理入住" in notices()[-1] and "按鍵" in notices()[-1]
    print("PASS admin rendering, user-initiated shortcut and double tap",flush=True)

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE,
          dict(ROOM_PROFILE,roomNumber="202",enabled=False),dict(ROOM_PROFILE,roomNumber="301")]}))
        (root/"mock.cjs").write_text(RELAY)
        env={k:v for k,v in os.environ.items() if k in ("PATH","HOME","LANG","TMPDIR")}
        env.update(NUBO_PUBLIC_URL=BASE,NUBO_DATA_DIR=tmp,NUBO_ADMIN_SESSION_SECRET=SECRET,
            NUBO_ADMIN_GOOGLE_EMAIL=EMAIL,GOOGLE_CLIENT_ID="offline",GOOGLE_CLIENT_SECRET="offline",
            NUBO_HOTEL_LINE_RELAY_URL="http://127.0.0.1:1/mock",NUBO_HOTEL_LINE_RELAY_SECRET="local-only")
        server=subprocess.Popen(["node","-r",str(root/"mock.cjs"),"node_modules/next/dist/bin/next",
            "start","-H","127.0.0.1","-p",str(PORT)],env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1",PORT)):break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-dev-shm-usage","--mute-audio"])
                run(b,root)
                b.close()
        finally:
            server.terminate()
            server.wait()
