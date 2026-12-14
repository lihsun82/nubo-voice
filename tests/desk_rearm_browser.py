"""Local paired desk with fake camera, synthetic detections and offline call signalling."""
import os, tempfile, subprocess, time, socket
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, login, EMAIL, HEADERS, page_for
from desk_avatar_browser import INIT

MOCK = INIT.replace("bitmap.close();","bitmap.close(); window.framesSeen++;").replace(
    "const PC=window.RTCPeerConnection;", """
window.framesSeen=0;
const PC=class extends EventTarget {
  iceGatheringState='complete';
  addTrack(){}
  close(){}
  createDataChannel(){}
  async createOffer(){return {sdp:'local test only'}}
  async setLocalDescription(s){this.localDescription=s}
  async setRemoteDescription(){}
};
""")
def check(b):
    owner=page_for(b, owner=True)
    endpoint=BASE+"/api/desk-face/auto-wake"
    assert owner.request.put(endpoint,headers=HEADERS,data={"enabled":True}).json()["enabled"]
    page=page_for(b)
    page.context.grant_permissions(["microphone","camera"],origin=BASE)
    login(page.context,"nubo_guest_device",{"id":"test-desk","room":None})
    page.add_init_script(MOCK)
    page.route("**/api/web-voice",lambda r:r.fulfill(status=200,body="local mock"))
    page.goto(BASE+"/?avatar=orb",wait_until="domcontentloaded")
    def wait(js,ms=12000):
        page.wait_for_function(js,timeout=ms,polling=100)
    wait("framesSeen>5")
    page.evaluate("window.faces=true")
    wait("opened===1")
    button=page.locator(".nubo-phone-button")
    button.click()
    wait("closes===1 && mic.readyState==='ended'")
    print("PASS hangup releases microphone")
    page.wait_for_timeout(4000)
    assert page.evaluate("opened===1 && micCount===1")
    wait("opened===2")
    assert page.evaluate("performance.now()-closeMs>=6000")
    print("PASS same unmoved face wakes again after manual hang-up")
    button.click()
    wait("closes===2 && mic.readyState==='ended'")
    page.evaluate("""() => {
      window.faces=false;
      const v=[...document.querySelectorAll("video")].find(el=>el.srcObject);
      window.firstStream=v.srcObject;
      v.pause();
      window.beforeFreeze=framesSeen;
    }""")
    wait("firstStream.getVideoTracks()[0].readyState==='ended' && framesSeen>beforeFreeze+6",14000)
    assert page.evaluate("opened===2 && micCount===2")
    print("PASS recovered frozen camera without duplicate greeting")
    page.evaluate("window.faces=false")
    page.wait_for_timeout(3600)
    page.evaluate("window.faces=true")
    wait("opened===3")
    button.click()
    wait("closes===3")
    print("PASS next guest connects and hangs up")
    assert owner.request.put(endpoint,headers=HEADERS,data={"enabled":False}).ok
    wait("!document.querySelector('video[srcObject]') && ![...document.querySelectorAll('video')].some(v=>v.srcObject)")
    print("PASS admin disable releases camera")

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        env={**os.environ,"NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp,"NUBO_ADMIN_SESSION_SECRET":SECRET,
             "NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,"GOOGLE_CLIENT_ID":"offline","GOOGLE_CLIENT_SECRET":"offline"}
        server=subprocess.Popen(["node","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",str(PORT)],env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1",PORT)):break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=[
                    "--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream","--autoplay-policy=no-user-gesture-required"])
                try: check(b)
                finally: b.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
