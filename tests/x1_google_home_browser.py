"""Local X1 settings handoff, real one-time code route, fake native device only."""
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
    field.fill("00000000")
    app.get_by_text("進入 Google Home 設定", exact=True).click()
    app.get_by_role("alert").wait_for()
    field.fill(code)
    app.get_by_text("進入 Google Home 設定", exact=True).click()
    app.get_by_text("連接 Google Home", exact=True).click()
    app.get_by_text("壁燈", exact=True).wait_for()
    app.get_by_label("預設房間").select_option("207")
    assert app.evaluate("commands") == []
    assert app.request.post(BASE + PATH, headers=headers, data={"action": "redeem", "code": code}).status == 401
    assert not app.request.get(BASE + "/api/admin/session").json()["authenticated"]
    assert not app.context.cookies()
    app.get_by_text("返回旅客首頁", exact=True).click()
    app.wait_for_url(BASE + "/")
    assert app.evaluate("localStorage.getItem('nubo_google_home_room_v1')") == "207"
    app.goto(BASE + "/smart-home")
    field.wait_for()
    assert not errors, errors
    assert not writes, writes
    print("PASS X1 touch entry, unauthenticated/cross-site rejection, single-use code, auto-scan, binding and relock")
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
            scenario(browser)
            browser.close()
    finally:
        process.terminate()
        process.wait()
