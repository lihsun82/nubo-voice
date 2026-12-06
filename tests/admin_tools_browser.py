"""Run after npm run build. Use local assets only and fake every API and device."""
import os
import socket
import subprocess
import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:3169"
NATIVE = """
window.commands = [];
window.NuboNative = {
  googleHomeStatus: () => JSON.stringify({ok:true,available:true,enabled:true}),
  googleHomeRequestPermissions: id => reply(id,{}),
  googleHomeListDevices: id => {
    const room = {room:'207',roomId:'2',structure:'測試',structureId:'0'};
    return reply(id, {rooms:[room],devices:[
      {...room,deviceId:'a',device:'壁燈',controllable:true,offSupported:false},
      {...room,deviceId:'b',device:'溫度計',controllable:false}
    ]});
  },
  googleHomeControl: (id,...args) => { commands.push(args); return reply(id,{controlled:1}); }
};
function reply(requestId, value) {
  window.dispatchEvent(new CustomEvent('nubo:google-home-result',
    {detail:{requestId,ok:true,...value}}));
  return true;
}
"""


def check(browser, width, mode):
    writes, errors, gets = [], [], []
    page = browser.new_page(viewport={"width": width, "height": 1024}, service_workers="block")
    page.set_default_timeout(6500)
    page.on("pageerror", lambda error: errors.append(str(error)))
    if mode == "native":
        page.add_init_script(NATIVE)
    ready = mode == "web"
    fixtures = {
        "/api/admin/session": {"configured": True, "authenticated": mode != "guest", "email": "test@example.invalid"},
        "/api/admin/config": {"wakeWords": ["NUBO"], "idleSeconds": 30, "musicEnabled": False},
        "/api/room-photos": {"floors": []},
        "/api/tasks": {"tasks": [{"id": "expired", "title": "逾期測試", "status": "active",
                                   "nextRunAt": "2000-01-01T00:00:00Z"}], "runs": []},
        "/api/smart-home/light": {"ok": True, "enabled": ready, "available": ready},
        "/api/hotel-radar/report": {"speechText": "測試行情內容"},
        "/api/v12/notifications": {"notifications": []},
        "/api/agents/delegate": {"runs": []},
        "/api/research/run": {"result": "測試研究內容"},
    }

    def intercept(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(BASE + "/"):
            return route.abort()
        if req.method != "GET":
            writes.append((req.method, path))
            return route.fulfill(json=fixtures.get(path, {}))
        if path.startswith("/api/"):
            gets.append(path)
            return route.fulfill(json=fixtures.get(path, {}))
        return route.continue_()

    page.route("**/*", intercept)
    page.goto(BASE + "/admin")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= innerWidth")
        assert not errors, errors

    if mode == "guest":
        page.get_by_text("管理員登入", exact=True).wait_for()
        assert button("Google Home").count() == 0 and "/api/smart-home/light" not in gets
        assert "/api/admin/config" not in gets
    else:
        button("Google Home").wait_for()
        if mode == "native":
            button("連接 Google Home").click()
            page.get_by_text("壁燈", exact=True).wait_for()  # permission triggers a scan
            button("掃描房間與裝置").click()
            assert button("開啟整間裝置").is_disabled()
            assert not page.evaluate("localStorage.getItem('nubo_google_home_room_v1')")
            page.get_by_label("預設房間").select_option("207")
            assert page.evaluate("localStorage.getItem('nubo_google_home_room_v1')") == "207"
            assert button("關閉").is_disabled() and button("開啟").is_enabled()
            page.once("dialog", lambda dialog: dialog.dismiss())
            button("開啟").click()
            assert page.evaluate("commands") == []
            page.once("dialog", lambda dialog: dialog.accept())
            button("開啟").click()
            assert page.evaluate("commands") == [["on", "207", "壁燈"]]
            assert "/api/smart-home/light" not in gets
        elif mode == "web":
            page.get_by_text("網頁橋接已設定", exact=True).wait_for()
            assert button("開啟智慧燈").is_enabled()
        else:
            page.get_by_text("瀏覽器模式", exact=True).wait_for()
            assert button("取得 X1 設定碼").is_enabled()
            assert button("開啟智慧燈").count() == button("連接 Google Home").count() == 0
        fits()
        assert not writes
        assert page.locator('nav[aria-label="獨立工具"] a').count() == 8
        assert page.locator('a[href="/smart-home"]').is_visible()
        assert page.locator("h1").bounding_box()["height"] < 50
        for href in page.locator('nav a[href^="#"]').evaluate_all("els => els.map(e=>e.hash)"):
            assert page.locator(href).count() == 1, href
        page.locator("#wake textarea").fill("尚未儲存")
        for tab, label in [("帳號與工具", "工具與帳號整合"), ("Gmail 聯絡人", "Gmail 固定聯絡人"),
                           ("任務追蹤", "逾期測試"), ("AI 交辦紀錄", "Agent 交辦中心"),
                           ("研究分析", "開始研究"), ("旅館行情", "讀取台中行情快照"), ("系統通知", "讀取最近 30 則通知")]:
            button(tab).click()
            page.get_by_text(label, exact=True).first.wait_for()
            fits()
        assert not writes, writes
        button("讀取最近 30 則通知").click()
        page.get_by_text("目前沒有通知。", exact=True).wait_for()
        button("旅館行情").click()
        button("讀取台中行情快照").click()
        page.get_by_text("測試行情內容", exact=True).wait_for()
        button("研究分析").click()
        page.locator("#research-question").fill("離線測試")
        button("開始研究").click()
        page.get_by_text("測試研究內容", exact=True).wait_for()
        assert writes == [("POST", "/api/research/run")], writes
        button("Google Home").click()
        assert page.locator("#wake textarea").input_value() == "尚未儲存"
        button("登出").click()
        page.get_by_text("管理員登入", exact=True).wait_for()
        assert button("Google Home").count() == 0
        assert writes[-1] == ("DELETE", "/api/admin/session")
    fits()
    page.close()
    print("PASS", width, mode)


if __name__ == "__main__":
    server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3169"],
                              stdout=subprocess.DEVNULL)
    try:
        for _ in range(150):
            with socket.socket() as sock:
                if not sock.connect_ex(("127.0.0.1", 3169)):
                    break
            time.sleep(.05)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox"])
            for size, mode in [(390, "guest"), (390, "unavailable"), (768, "native"), (1280, "web")]:
                check(browser, size, mode)
            browser.close()
    finally:
        server.terminate()
        server.wait()
