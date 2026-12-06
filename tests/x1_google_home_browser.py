"""Web/PWA admin entry and X1 settings handoff. Local API, fake native device only."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import socket
import subprocess
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from admin_tools_browser import NATIVE

BASE = "http://127.0.0.1:3172"
PATH = "/api/admin/google-home-code"
EMAIL = "local-test@example.invalid"
SECRET = secrets.token_hex(32)


def encoded(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def local_cookie():
    claims = encoded(json.dumps({"sub": "local-only", "email": EMAIL,
                                 "expiresAt": (time.time() + 300) * 1000}).encode())
    return claims + "." + encoded(hmac.new(SECRET.encode(), claims.encode(), hashlib.sha256).digest())


def web_entry(browser, path, touch):
    page = browser.new_page(viewport={"width": 390 if touch else 1280, "height": 850},
                            has_touch=touch, is_mobile=touch, service_workers="block")
    requests = []
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(4500)

    def intercept(route):
        url = route.request.url
        if not url.startswith(BASE + "/"):
            return route.abort()
        endpoint = urlsplit(url).path
        if endpoint.startswith("/api/"):
            requests.append(endpoint)
            if endpoint == "/api/admin/session":
                return route.fulfill(json={"configured": True, "authenticated": False})
            return route.fulfill(json={"ok": True, "floors": []})
        return route.continue_()

    page.route("**/*", intercept)
    page.goto(BASE + path)
    version = page.locator(".nubo-kiosk-release span")
    version.wait_for()
    page.wait_for_timeout(650)
    activate = version.tap if touch else version.click
    if touch:
        for _ in range(3):
            activate()
        page.get_by_text("再點 2 次", exact=True).wait_for()
        page.locator(".nubo-release-hint").wait_for(state="hidden")
    for _ in range(4):
        activate()
    page.get_by_text("再點 1 次", exact=True).wait_for()
    assert page.url == BASE + path and "/api/admin/session" not in requests
    activate()
    page.wait_for_url("**/admin")
    page.get_by_text("管理員登入", exact=True).wait_for()
    assert "/api/admin/config" not in requests and PATH not in requests
    assert not errors, errors
    page.close()
    print("PASS web admin entry and login gate", path, "touch" if touch else "mouse")


def scenario(browser):
    admin = browser.new_page(viewport={"width": 390, "height": 850}, service_workers="block")
    app = browser.new_page(viewport={"width": 390, "height": 850}, service_workers="block", has_touch=True)
    errors, writes = [], []
    app.add_init_script(NATIVE)

    def route(req):
        path = urlsplit(req.request.url).path
        if not req.request.url.startswith(BASE + "/"):
            return req.abort()
        if path in [PATH, "/api/admin/session"]:
            return req.continue_()
        if req.request.method != "GET":
            writes.append(path)
        if path.startswith("/api/"):
            return req.fulfill(json={"ok": True, "available": False, "enabled": False})
        return req.continue_()

    for page in (admin, app):
        page.route("**/*", route)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(10000)
    headers = {"Origin": BASE, "x-nubo-admin-action": "1"}
    assert app.request.post(BASE + PATH, headers=headers, data={"action": "issue"}).status == 401
    admin.context.add_cookies([{"url": BASE, "name": "nubo_admin_session", "value": local_cookie()}])
    assert admin.request.post(BASE + PATH, headers={**headers, "Origin": "https://outside.invalid"},
                              data={"action": "issue"}).status == 403
    admin.goto(BASE + "/smart-home")
    admin.get_by_text("裝置清單", exact=True).wait_for()
    admin.get_by_label("預設房間", exact=True).fill("舊房間")
    admin.get_by_text("儲存房間並取得 X1 設定碼", exact=True).click()
    old = admin.locator('[role="status"] strong').inner_text()
    assert admin.request.get(BASE + PATH).json()["requested"] == "舊房間"
    admin.get_by_text("結束配對", exact=True).click()
    admin.get_by_text("取得 X1 設定碼", exact=True).click()
    code = admin.locator('[role="status"] strong').inner_text()
    assert len(code) == 8 and code.isdigit()
    app.goto(BASE + "/?native=android-v12")
    footer = app.locator(".nubo-kiosk-release span")
    footer.wait_for()
    app.wait_for_timeout(650)
    for _ in range(4):
        footer.tap()
    assert "/smart-home" not in app.url
    footer.tap()
    app.wait_for_url("**/smart-home")
    assert app.get_by_text("掃描房間與裝置", exact=True).count() == 0
    field = app.get_by_placeholder("輸入 8 位數字")
    field.fill(old if old != code else "00000000")
    app.get_by_text("進入 Google Home 設定", exact=True).click()
    app.get_by_role("alert").wait_for()
    field.fill(code)
    app.get_by_text("進入 Google Home 設定", exact=True).click()
    app.get_by_text("連接 Google Home", exact=True).click()
    app.get_by_text("壁燈", exact=True).wait_for()
    assert app.request.get(BASE + PATH).status == 401
    assert app.request.post(BASE + PATH, headers=headers, data={"action": "poll", "token": "0"*64}).status == 401
    admin.get_by_text("壁燈", exact=True).wait_for()
    info = admin.request.get(BASE + PATH).json()
    assert info["phase"] == "scanned" and "code" not in info and "token" not in info
    assert all(key not in json.dumps(info) for key in ("deviceId", "roomId", "structureId"))
    assert admin.request.post(BASE + PATH, headers=headers, data={
        "action": "select", "id": info["id"], "room": "不存在"}).status == 400
    admin.reload()
    admin.get_by_text("壁燈", exact=True).wait_for()
    admin.get_by_role("combobox", name="預設房間").select_option("207")
    admin.get_by_text("傳送房間設定至 X1", exact=True).click()
    app.get_by_text("確認套用網頁設定", exact=True).wait_for()
    assert not app.evaluate("localStorage.getItem('nubo_google_home_room_v1')")
    admin.get_by_text("待 X1 確認：207", exact=True).wait_for()
    app.get_by_text("確認套用網頁設定", exact=True).click()
    admin.get_by_text("X1 已套用：207", exact=True).wait_for()
    assert admin.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert app.evaluate("localStorage.getItem('nubo_google_home_room_v1')") == "207"
    assert app.evaluate("commands") == []
    assert app.request.post(BASE + PATH, headers=headers, data={"action": "redeem", "code": code}).status == 401
    assert not app.request.get(BASE + "/api/admin/session").json()["authenticated"]
    assert not app.context.cookies()
    app.get_by_text("返回旅客首頁", exact=True).click()
    app.wait_for_url(BASE + "/")
    assert app.evaluate("localStorage.getItem('nubo_google_home_room_v1')") == "207"
    app.goto(BASE + "/smart-home")
    field.wait_for()
    admin.get_by_text("結束配對", exact=True).click()
    admin.get_by_text("取得 X1 設定碼", exact=True).wait_for()
    assert admin.request.get(BASE + PATH).json() == {"phase": "idle"}
    assert not errors, errors
    assert not writes, writes
    print("PASS X1 touch entry, unauthenticated/cross-site rejection, single-use code, auto-scan, web room selection, local confirmation, cleanup and relock")
    app.close()
    admin.close()


if __name__ == "__main__":
    env = {**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
           "NUBO_ADMIN_SESSION_SECRET": SECRET, "GOOGLE_CLIENT_ID": "local-test"}
    process = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3172"],
                               stdout=subprocess.DEVNULL, env=env)
    try:
        for _ in range(150):
            with socket.socket() as sock:
                if not sock.connect_ex(("127.0.0.1", 3172)):
                    break
            time.sleep(.05)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox"])
            web_entry(browser, "/?source=pwa", True)
            web_entry(browser, "/", False)
            scenario(browser)
            browser.close()
    finally:
        process.terminate()
        process.wait()
