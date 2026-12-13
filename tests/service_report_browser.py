"""Offline end-to-end application and instrumentation test. No external traffic."""
from pathlib import Path
import base64,csv,gzip,io,json,os,socket,subprocess,tempfile,time
from datetime import datetime,timezone,timedelta
from playwright.sync_api import sync_playwright
from room_voice_browser import PORT,BASE,EMAIL,SECRET,page_for

api=BASE+"/api/admin/usage/services"
tz=timezone(timedelta(hours=8))
today=datetime.now(tz).replace(hour=0,minute=0,second=0,microsecond=0)
start=int(today.timestamp()*1000)
archive=today-timedelta(hours=23)
def iso(t):
    return t.astimezone(timezone.utc).isoformat().replace("+00:00","Z")
def config(directory):
    hour=start//3600000
    history=dict(version=1,**{"from":start-6*86400000},to=start+3600000,
      rows=[[hour-143,0,0,5],[hour-24,0,0,2],[hour-3,0,0,8],[hour-2,0,1,1],
            [hour-2,5,0,1],[hour-1,5,2,3],[hour-2,1,3,1],[hour,0,0,3]])
    history["to"]=min(int(time.time()*1000),history["to"])
    return {**os.environ,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
        "GOOGLE_CLIENT_ID":"fake","GOOGLE_CLIENT_SECRET":"fake","NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":directory,
        "NUBO_SERVICE_HISTORY_V1":base64.b64encode(gzip.compress(json.dumps(history).encode())).decode(),
        "NUBO_USAGE_BASELINE":json.dumps({"from":iso(archive),"to":iso(archive+timedelta(days=1))})}
def checks(b):
    guest=page_for(b,"201")
    owner=page_for(b,owner=True)
    assert guest.request.get(api).status==401
    assert guest.request.get(BASE+"/admin/usage/services",max_redirects=0).status==307
    owner.goto(BASE+"/admin")
    owner.get_by_role("link",name="語音營運報表",exact=True).click()
    owner.get_by_role("table",name="各項服務請求").wait_for()
    metrics=owner.locator("article strong")
    assert metrics.all_inner_texts()==["15","1","3 / 4"],metrics.all_inner_texts()
    assert "75%" in owner.inner_text("aside")
    assert metrics.first.evaluate("(el)=>getComputedStyle(el).color")=="rgb(21, 60, 52)"
    assert owner.locator("h2").first.evaluate("(el)=>getComputedStyle(el).color")=="rgb(21, 60, 52)"
    assert owner.locator("table").first.locator("tbody tr").count()==8
    assert owner.locator("table").last.locator("tbody tr").count()==6
    owner.get_by_role("button",name="21 時 8 次").click()
    assert "21 時至 22 時" in owner.inner_text("main")
    with owner.expect_download() as file:
        owner.get_by_role("button",name="下載 CSV").click()
    contents=list(csv.reader(io.StringIO(file.value.path().read_text(encoding="utf-8-sig"))))
    assert ["建立語音連線","15","1","0","0"] in contents
    assert ["空房查詢","1","0","3","0"] in contents
    owner.locator("nav button").last.click()
    assert metrics.all_inner_texts()==["11","1","3 / 4"]
    owner.locator("table").last.locator("tbody button").first.click()
    assert metrics.all_inner_texts()==["10","1","3 / 4"]
    owner.get_by_role("button",name="近 30 天").click()
    assert owner.locator("table").last.locator("tbody tr").count()==30
    assert metrics.all_inner_texts()==["18","1","3 / 4"]
    owner.get_by_label("選定單日").select_option(index=4)
    assert "查無" in owner.inner_text("aside")
    assert owner.get_by_role("button",name="下載 CSV").is_disabled()
    owner.get_by_role("button",name="今天").click()
    current=owner.request.get(api).json()
    unchanged=owner.request.get(api,headers={"X-Nubo-Revision":current["revision"]}).json()
    assert unchanged["unchanged"] and unchanged["rows"]==[]
    # No valid pairing or credentials. The endpoint rejects without invoking providers.
    anon=page_for(b)
    status=anon.request.post(BASE+"/api/web-voice?test=never-keep-this",data={"test":"do-not-store"}).status
    assert 400<=status<499,status
    owner.wait_for_function("document.querySelector('table tbody tr td:last-child').innerText==='1'",timeout=8000)
    after=owner.request.get(api).json()
    assert len(after["rows"])==len(current["rows"])+1
    assert sum(r[3] for r in after["rows"] if r[1:3]==[0,3])==1
    assert "never-keep-this" not in json.dumps(after)
    print("PASS access control, 8 services, 24 hours, daily filters, archive, CSV and live update",flush=True)
    owner.get_by_role("button",name="六日總覽").click()
    for width in [320,360,390,768,1280]:
        owner.set_viewport_size({"width":width,"height":860})
        assert owner.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
    if os.getenv("REPORT_CAPTURE"):
        for width in [390,1280]:
            owner.set_viewport_size({"width":width,"height":900})
            owner.screenshot(path=os.environ["REPORT_CAPTURE"]+str(width)+".png",full_page=True)
    print("PASS phone and desktop layout",flush=True)
if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        proc=subprocess.Popen(["node","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",str(PORT)],env=config(tmp))
        try:
            for _ in range(160):
                with socket.socket() as c:
                    if not c.connect_ex(("127.0.0.1",PORT)):break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-gpu"])
                checks(b)
                b.close()
        finally:
            proc.terminate()
            proc.wait()
