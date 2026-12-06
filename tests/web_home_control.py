"""Run against a local Next build only. No Google account, cloud light API or real equipment."""
import os
import socket
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from x1_google_home_browser import EMAIL, SECRET, PATH, local_cookie, NATIVE

BASE = "http://127.0.0.1:3174"
headers = {"Origin": BASE, "x-nubo-admin-action": "1"}


def test_control(browser):
    web, x1 = [browser.new_page(viewport={"width": 390, "height": 852}, service_workers="block")
               for _ in range(2)]
    errors, writes = [], []
    def route(r):
        req = r.request
        if not req.url.startswith(BASE + "/"):
            return r.abort()
        path = urlsplit(req.url).path
        if path in [PATH, "/api/admin/session"]:
            return r.continue_()
        if req.method != "GET":
            writes.append(path)
        if path.startswith("/api/"):
            return r.fulfill(json={"ok": True, "available": False, "enabled": False, "floors": []})
        return r.continue_()

    for page in (web, x1):
        page.route("**/*", route)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.set_default_timeout(12000)
    x1.add_init_script(NATIVE.replace("deviceId:'a'", "deviceId:window.testId || 'a'")
                       .replace("offSupported:false", "offSupported:true"))
    web.context.add_cookies([{"url": BASE, "name": "nubo_admin_session", "value": local_cookie()}])
    def btn(label):
        return web.get_by_role("button", name=label, exact=True)
    def info():
        return web.request.get(BASE + PATH).json()
    def post(page, **data):
        return page.request.post(BASE + PATH, headers=headers, data=data)
    def confirm(label):
        web.once("dialog", lambda d: d.accept())
        btn(label).click()
    assert post(web, action="listen").status == 401
    assert post(x1, action="enableRelay", token="0"*64).status == 401
    web.goto(BASE + "/smart-home")
    btn("取得 X1 設定碼").click()
    code = web.locator('[role="status"] strong').inner_text()
    x1.goto(BASE + "/smart-home")
    x1.get_by_placeholder("輸入 8 位數字").fill(code)
    x1.get_by_text("進入 Google Home 設定", exact=True).click()
    x1.get_by_text("連接 Google Home", exact=True).click()
    web.get_by_text("壁燈", exact=True).wait_for()
    assert "remote" not in info()
    x1.get_by_text("啟用 Web App 控制", exact=True).click()
    web.get_by_text("X1 已連線", exact=True).wait_for()
    assert [c["httpOnly"] and c["secure"] for c in x1.context.cookies() if c["name"] == "nubo_x1_control"] == [True]
    assert not x1.request.get(BASE + "/api/admin/session").json()["authenticated"]
    assert post(web, action="end", id=info()["id"]).status == 200
    x1.get_by_text("返回旅客首頁", exact=True).click()
    x1.wait_for_url(BASE + "/")
    x1.wait_for_timeout(900)
    web.reload()
    web.get_by_text("X1 已連線", exact=True).wait_for()
    r = info()["remote"]
    stale = {"action":"remote","id":r["id"],"version":r["version"],"op":"on",
             "target":{"room":"207","structure":"測試","device":"壁燈"}}
    assert post(x1, **stale).status == 401
    assert post(web, **{**stale, "target":{**stale["target"], "device":"燈"}}).status == 400
    assert post(web, **{**stale, "target":{**stale["target"], "device":"溫度計"}}).status == 400
    assert btn("開啟整間裝置").count() == 0
    web.once("dialog", lambda d: d.dismiss())
    btn("開啟").click()
    assert x1.evaluate("commands") == []
    confirm("開啟")
    web.get_by_text("X1 已回報開啟成功", exact=False).wait_for()
    assert x1.evaluate("commands") == [["on","207","壁燈"]]
    assert post(web, **stale).status == 409
    assert web.get_by_text("X1 離線", exact=True).count() == 0
    web.get_by_role("combobox", name="選擇房間").select_option(label="測試 / 207")
    confirm("關閉整間裝置")
    web.get_by_text("X1 已回報關閉成功", exact=False).wait_for()
    assert x1.evaluate("commands") == [["on","207","壁燈"],["off","207","壁燈"]]
    assert web.evaluate("document.documentElement.scrollWidth <= innerWidth")
    x1.evaluate("window.testId = 'replaced'")
    confirm("開啟")
    web.get_by_text("未能確認全部完成", exact=False).wait_for()
    assert len(x1.evaluate("commands")) == 2
    btn("重新掃描裝置").click()
    web.get_by_text("裝置清單已更新。", exact=True).wait_for()
    x1.goto("about:blank")
    for _ in range(36):
        if not info()["remote"]["online"]:
            break
        web.wait_for_timeout(500)
    assert not info()["remote"]["online"]
    btn("更新連線狀態").click()
    web.get_by_text("X1 離線", exact=True).wait_for()
    expect(btn("開啟")).to_be_disabled()
    assert post(web, **{**stale, "version":info()["remote"]["version"]}).status == 409
    x1.goto(BASE + "/")
    web.get_by_text("X1 已連線", exact=True).wait_for()
    assert x1.evaluate("commands") == []
    confirm("解除網頁控制")
    btn("取得 X1 設定碼").wait_for()
    assert "remote" not in info()
    assert post(x1, action="listen").status == 401
    assert not errors and not writes, (errors,writes)
    print("PASS opt-in, kiosk return, secure web control, cancellation, room, identity change, rescan, offline, no replay, revoke")
    web.close()
    x1.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        env = {**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
               "NUBO_ADMIN_SESSION_SECRET": SECRET, "GOOGLE_CLIENT_ID": "local-test", "NUBO_DATA_DIR": folder}
        server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3174"],
                                  stdout=subprocess.DEVNULL, env=env)
        try:
            for _ in range(150):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1", 3174)):
                        break
                time.sleep(.05)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox"])
                test_control(browser)
                browser.close()
        finally:
            server.terminate()
            server.wait()
