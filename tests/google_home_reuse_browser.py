"""Exercise the X1 settings WebView against a local build and a fake Android bridge."""
import os
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import expect, sync_playwright

PORT = 3178
BASE = f"http://127.0.0.1:{PORT}"
URL = BASE + "/smart-home"
ROOM = "nubo_google_home_room_v1"

# Deliberately track Android consent separately from the WebView's room choice.
BRIDGE = """
(() => {
  const room = {structureId:"A", structure:"一館", roomId:"1", room:"主臥室"};
  const other = {...room, structureId:"B", structure:"二館", roomId:"2"};
  const lamp = {...other, deviceId:"3", device:"壁燈", controllable:true};
  const reply = (requestId, data) => {
    setTimeout(() => window.dispatchEvent(new CustomEvent("nubo:google-home-result",
      {detail:{requestId, ...data}})), 35);
    return true;
  };
  const bump = name => localStorage[name] = String(Number(localStorage[name] || 0) + 1);
  window.resumeX1 = () => {
    for (const event of ["nubo:native-foreground", "nubo-native-ready", "online"])
      window.dispatchEvent(new Event(event));
  };
  window.NuboNative = {
    googleHomeStatus: () => JSON.stringify({ok:true, available:true, enabled:true}),
    googleHomeRequestPermissions(id) {
      bump("prompts");
      window.resumeX1();
      if (window.cancelChange) return reply(id, {ok:false, status:"CANCELLED"});
      localStorage.grant = "yes";
      return reply(id, {ok:true});
    },
    googleHomeListDevices(id) {
      bump("reads");
      if (window.failure) return reply(id, {ok:false, error:window.failure});
      if (localStorage.grant !== "yes")
        return reply(id, {ok:false, error:"HomeException 7: permission denied"});
      if (window.empty > 0) {
        window.empty--;
        return reply(id, {ok:true, rooms:[], devices:[]});
      }
      return reply(id, {ok:true, rooms:[room,other], devices:[lamp]});
    },
    googleHomeControl(id) {
      bump("controls");
      return reply(id, {ok:true});
    }
  };
})();
"""


def run(browser):
    context = browser.new_context(viewport={"width": 390, "height": 852}, service_workers="block")
    context.add_init_script(BRIDGE)
    config_status = 200
    errors = []
    context.on("weberror", lambda event: errors.append(str(event.error)))

    def route(request):
        url = request.request.url
        if url == BASE + "/api/guest-config":
            request.fulfill(status=config_status, json={"room": {"roomNumber": "201"}})
        elif url.startswith(BASE + "/") and "/api/" not in url:
            request.continue_()
        else:
            request.abort()

    context.route("**/*", route)
    page = context.new_page()
    page.goto(URL)

    def count(name):
        return page.evaluate("key => Number(localStorage[key] || 0)", name)

    def connected():
        expect(page.get_by_text("X1 已連線", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="連接 Google Home")).to_have_count(0)
        expect(page.locator("select")).to_be_enabled()

    def saved():
        assert page.evaluate("key => localStorage.getItem(key)", ROOM) == "主臥室"

    expect(page.get_by_text("需要授權", exact=True)).to_be_visible()
    assert count("prompts") == 0
    page.get_by_role("button", name="連接 Google Home").click()
    connected()
    assert count("prompts") == 1 and count("reads") == 2
    expect(page.locator("option").nth(1)).to_have_js_property("disabled", True)
    page.locator("select").select_option(label="二館 / 主臥室")
    expect(page.get_by_text("本機已綁定 主臥室。")).to_be_visible()
    saved()

    # A new WebView uses the existing grant and selects the controllable room,
    # even though the other home has a room with the exact same name.
    page.close()
    page = context.new_page()
    page.goto(URL)
    connected()
    expect(page.locator("option:checked")).to_have_text("二館 / 主臥室")
    expect(page.get_by_role("button", name="開啟整間裝置")).to_be_enabled()
    assert count("prompts") == 1 and count("controls") == 0

    before = count("reads")
    page.evaluate("window.empty = 1; window.resumeX1()")
    page.wait_for_function("n => Number(localStorage.reads) === n + 2", arg=before)
    connected()
    assert count("reads") == before + 2
    page.evaluate("window.empty = 2; window.resumeX1()")
    expect(page.get_by_text("未找到裝置", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="連接 Google Home")).to_have_count(0)
    saved()
    page.get_by_role("button", name="重新檢查").click()
    connected()
    page.evaluate("window.failure = 'HomeException 14: unavailable'; window.resumeX1()")
    expect(page.get_by_text("暫時無法讀取", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="連接 Google Home")).to_have_count(0)
    expect(page.locator("select")).to_have_count(0)
    saved()
    page.evaluate("window.failure = ''; window.dispatchEvent(new Event('online'))")
    connected()
    assert count("prompts") == 1

    # Device pairing failure, a disabled room and a network outage are distinct.
    before = count("reads")
    for config_status, heading in [(401, "這台 X1 尚未配對房間"), (409, "這間房的 NUBO 尚未啟用"),
                                   (503, "暫時無法確認房間設定")]:
        page.reload()
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
        assert count("reads") == before
        saved()
    config_status = 200
    page.evaluate("window.dispatchEvent(new Event('online'))")
    connected()
    assert count("prompts") == 1

    page.evaluate("localStorage.grant = ''; window.resumeX1()")
    expect(page.get_by_text("需要授權", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="開啟整間裝置")).to_have_count(0)
    saved()
    assert count("prompts") == 1
    page.get_by_role("button", name="連接 Google Home").click()
    connected()
    assert count("prompts") == 2
    page.evaluate("window.cancelChange = true")
    page.get_by_text("帳號與住家設定", exact=True).click()
    page.get_by_role("button", name="更換帳號或住家").click()
    expect(page.get_by_role("status")).to_have_text("已取消 Google Home 授權操作。")
    connected()
    saved()
    assert count("prompts") == 3 and count("controls") == 0
    assert not errors, errors
    context.close()
    print("PASS X1 first consent, reopen, resume, cold sync, outage, pairing, revocation and cancelled change")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        server = subprocess.Popen(
            ["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", str(PORT)],
            stdout=subprocess.DEVNULL, env={**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_DATA_DIR": folder})
        try:
            for _ in range(150):
                with socket.socket() as connection:
                    if not connection.connect_ex(("127.0.0.1", PORT)):
                        break
                time.sleep(.05)
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                                     args=["--no-sandbox", "--disable-gpu"])
                run(browser)
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
