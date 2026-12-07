"""Room NUBO management and assignment. Local build, fake owner, no device control."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:3175"
EMAIL = "room-test@example.invalid"
SECRET = secrets.token_hex(32)
WRITE = {"Origin": BASE, "x-nubo-admin-action": "1"}


def encoded(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def owner_cookie():
    claims = encoded(json.dumps({"sub": "room-owner", "email": EMAIL,
                                 "expiresAt": (time.time() + 300) * 1000}).encode())
    signature = encoded(hmac.new(SECRET.encode(), claims.encode(), hashlib.sha256).digest())
    return claims + "." + signature


def run(browser):
    admin = browser.new_page(viewport={"width": 390, "height": 852}, service_workers="block")
    admin.context.add_cookies([{"url": BASE, "name": "nubo_admin_session", "value": owner_cookie()}])
    admin.set_default_timeout(12000)
    errors = []
    admin.on("pageerror", lambda error: errors.append(str(error)))
    admin.goto(BASE + "/admin")
    admin.get_by_role("heading", name="客房 NUBO", exact=True).wait_for()
    admin.get_by_role("heading", name="NUBO 雲端後端", exact=True).wait_for()
    admin.get_by_text("已連線", exact=True).first.wait_for()
    admin.get_by_text("未設定（不影響 X1）", exact=True).wait_for()
    assert admin.get_by_text("X1 設定碼", exact=False).count() == 0
    admin.get_by_label("房號", exact=True).fill("201")
    assert admin.get_by_label("房內助理名稱").input_value() == "201房 NUBO 語音小姐"
    admin.get_by_label("可語音開關房內燈光").check()
    admin.get_by_label("燈光控制來源").select_option("home-assistant")
    admin.get_by_label("裝置名稱或 Home Assistant entity_id").fill("light.room_201")
    admin.get_by_role("button", name="儲存房間設定", exact=True).click()
    admin.get_by_text("201 房設定已儲存。", exact=True).wait_for()
    profile = admin.request.get(BASE + "/api/admin/rooms").json()["rooms"][0]
    assert profile["roomNumber"] == "201" and profile["musicEnabled"] and profile["weatherEnabled"]
    assert profile["lightProvider"] == "home-assistant" and profile["lightDevice"] == "light.room_201"
    admin.get_by_role("button", name="產生房間裝置配對碼", exact=True).click()
    code = admin.locator("strong").filter(has_text="配對碼").inner_text().split()[-1]
    assert len(code) == 10 and code.isdigit()

    room = browser.new_context(viewport={"width": 390, "height": 852}, service_workers="block").new_page()
    room.goto(BASE + "/pair")
    room.locator("input").fill(code)
    room.get_by_role("button", name="完成配對", exact=True).click()
    room.wait_for_url(BASE + "/?room=201")
    issued = next(cookie for cookie in room.context.cookies() if cookie["name"] == "nubo_guest_device")
    assert issued["httpOnly"] and issued["secure"]
    # Production is HTTPS. The local HTTP server cannot send a Secure cookie,
    # so re-add the exact signed value without Secure for the remaining checks.
    room.context.add_cookies([{"url": BASE, "name": issued["name"], "value": issued["value"],
                               "httpOnly": True, "secure": False, "sameSite": "Lax"}])
    config_response = room.request.get(BASE + "/api/guest-config")
    assert config_response.headers["x-nubo-runtime-version"].startswith("web-")
    config = config_response.json()
    assert "room" in config, (config, room.context.cookies())
    assert config["runtimeVersion"].startswith("web-")
    assert config["room"] == {
        "roomNumber": "201", "assistantName": "201房 NUBO 語音小姐",
        "weatherEnabled": True, "lightEnabled": True, "weatherLocation": "台中市北區",
        "lightRoom": "201", "lightDevice": "light.room_201",
    }
    assert config["musicEnabled"] is True
    # The hotel assignment must not replace the Google Home room chosen on this X1.
    # Use a fresh view so the first post-pairing config reload cannot race goto().
    context = room.context
    room.close()
    room = context.new_page()
    room.goto(BASE + "/smart-home")
    room.evaluate("localStorage.setItem('nubo_google_home_room_v1', '主臥室')")
    room.goto(BASE + "/")
    room.get_by_text("201 房", exact=True).wait_for()
    room.get_by_text("201房 NUBO 語音小姐", exact=True).wait_for()
    assert room.evaluate("document.documentElement.dataset.nuboRoom") == "201"
    assert room.evaluate("localStorage.getItem('nubo_google_home_room_v1')") == "主臥室"
    blocked = room.request.post(BASE + "/api/smart-home/light", headers=WRITE,
                                data={"action": "on", "room": "999", "device": "other"})
    # No Home Assistant is configured in this local test. The request reached
    # only the 201 profile and could not control another room.
    assert blocked.status == 503

    front = browser.new_context().new_page()
    front.context.add_cookies([{"url": BASE, "name": "nubo_admin_session", "value": owner_cookie()}])
    response = front.request.post(BASE + "/api/admin/pairing", headers=WRITE, data={"thisDevice": True})
    assert response.status == 200
    front_cookie = next(cookie for cookie in front.context.cookies() if cookie["name"] == "nubo_guest_device")
    front.context.add_cookies([{"url": BASE, "name": front_cookie["name"], "value": front_cookie["value"],
                                "httpOnly": True, "secure": False, "sameSite": "Lax"}])
    assert front.request.get(BASE + "/api/guest-config").json()["room"] is None
    assert room.request.get(BASE + "/api/admin/rooms").status == 401
    assert room.request.get(BASE + "/api/admin/google-home-code").status == 404
    assert admin.request.put(BASE + "/api/admin/rooms", headers={**WRITE, "Origin": "https://outside.invalid"},
                             data=profile).status == 403
    assert admin.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    print("PASS room profile, 201 assignment, capabilities, front desk isolation, auth and mobile layout")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        env = {**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
               "NUBO_ADMIN_SESSION_SECRET": SECRET, "GOOGLE_CLIENT_ID": "room-test",
               "GOOGLE_CLIENT_SECRET": "local-test-only", "NUBO_DATA_DIR": folder}
        server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3175"],
                                  stdout=subprocess.DEVNULL, env=env)
        try:
            for _ in range(150):
                with socket.socket() as connection:
                    if not connection.connect_ex(("127.0.0.1", 3175)):
                        break
                time.sleep(.05)
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox"])
                run(browser)
                browser.close()
        finally:
            server.terminate()
            server.wait()
