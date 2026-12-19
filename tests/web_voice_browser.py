"""After npm run build, use two local Chrome peers with fake microphones.
No OpenAI credentials, real hotel data, or external calls are used.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, EMAIL, HEADERS, PORT, SECRET, ROOM_PROFILE, page_for

CONFIG = "/api/admin/web-voice"
WEB = {"Origin": BASE, "X-Nubo-Web-App": "1"}
ENDPOINT = "/api/web-voice"
LINK = BASE + "/admin?preview=gpt-live-1.1#voice"

# Only the external provider is mocked. Run the actual built Next.js route,
# including same-origin checks, administrator session and session serialization.
PROVIDER = r"""
const fs = require("node:fs");
// Intercept the real ws handshake on loopback. No audio or API access is needed.
const {WebSocketServer} = require(process.cwd() + "/node_modules/ws");
const side = new WebSocketServer({host:"127.0.0.1",port:0});
const dir = process.env.NUBO_DATA_DIR;
side.on("connection", (socket,req) => {
  if (req.headers.authorization !== "Bearer local-only") return socket.close();
  const sent = [];
  socket.on("message", data => {
    sent.push(JSON.parse(data));
    fs.writeFileSync(dir+"/last_hint",JSON.stringify(sent.at(-1)));
    fs.writeFileSync(dir+"/language", JSON.stringify(sent));
  });
  const push = (delta, id, speaker="input") =>
    socket.send(JSON.stringify({type:"session."+speaker+"_transcript.delta",event_id:id,delta}));
  push("歡迎光臨。","0","output");
  push("私","1"); push("はリー","2"); push("ですね","3"); push("ですね","3");
  push("こんにちは","4","output"); push("Hello, I'm Lee","5");
  push("Hello","6","output"); push("請問幾點退房？","7");
  fs.writeFileSync(dir+"/side_ready","yes");
});
require("node:https").request = opts => {
  if (opts.host !== "api.openai.com" || opts.path !== "/v1/live/sessions/local/attach")
    throw Error("unexpected external request");
  return require("node:http").request({host:"127.0.0.1",port:side.address().port,
    path:opts.path,headers:opts.headers});
};
const send = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url ?? String(input);
  if (url.startsWith("http://127.0.0.1:")) return send(input, init);
  if (url !== "https://api.openai.com/v1/live/sessions") throw new Error("offline");
  const req = new Request(url, init);
  const {session, transport} = await req.json();
  if (req.method !== "POST" || req.headers.get("authorization") !== "Bearer local-only" ||
      transport.type !== "webrtc" || !transport.sdp.includes("m=audio ")) throw new Error("invalid offer");
  const dir = process.env.NUBO_DATA_DIR;
  fs.writeFileSync(dir+"/settings", JSON.stringify(session));
  if (fs.existsSync(dir+"/denied")) {
    return Response.json({error:{message:"private provider diagnostic"}}, {status:403});
  }
  const sdp = fs.readFileSync(dir+"/answer", "utf8");
  return Response.json({session:{id:"local"}, transport:{type:"webrtc",sdp}}, {status:201});
};
"""

ANSWER = """async sdp => {
  const pc = window.other = new RTCPeerConnection();
  const mic = await navigator.mediaDevices.getUserMedia({audio:true});
  // Keep the remote test source quiet until the explicit playback check.
  mic.getAudioTracks()[0].enabled = false;
  pc.addTrack(mic.getAudioTracks()[0], mic);
  await pc.setRemoteDescription({type:'offer',sdp});
  await pc.setLocalDescription(await pc.createAnswer());
  await new Promise(resolve=>{
    pc.onicegatheringstatechange = () => { if(pc.iceGatheringState === 'complete') resolve(); };
    pc.onicegatheringstatechange();
  });
  return pc.localDescription.sdp;
}"""


def concierge_checks(page):
    def invoke(name, uid, args):
        page.evaluate("""([name,call_id,args])=>window.emit({type:'response.event',event:{
          type:'response.output_item.done',item:{type:'function_call',name,call_id,arguments:JSON.stringify(args)}}})""", [name,uid,args])
        page.wait_for_function("uid=>commands.some(c=>c.item?.call_id===uid)",arg=uid,timeout=6000)
        return page.evaluate("uid=>JSON.parse(commands.find(c=>c.item?.call_id===uid).item.output)",uid)
    queries = []
    def pms(route):
        queries.append(route.request.post_data_json)
        if len(queries)==1:
            route.fulfill(json={"source":"live","covered":True,"inventoryView":"guest-room-types-v1",
              "asOf":page.evaluate("new Date().toISOString()"),"roomTypes":[{"name":"智享雙人房","code":"CD","availableCount":2}]})
        else:
            route.fulfill(status=503,json={"error":"room_readiness_unverified"})
    page.route("**/api/pms/v1/availability",pms)
    stay = {"checkIn":"2026-12-12","adults":2,"navigation":"information_only"}
    assert invoke("pms_check_availability","missing",stay)["inventoryConfirmed"] is False and not queries
    quote = invoke("pms_check_availability","dates",{**stay,"nights":2})
    assert queries==[{"checkIn":"2026-12-12","checkOut":"2026-12-14","adults":2}],queries
    assert quote["stay"]["nights"]==2 and quote["reference"]["totalTwd"]==4760 and "roomTypes" not in quote,quote
    pending=invoke("pms_check_availability","today",{**stay,"checkIn":"2026-12-08","nights":1})
    assert pending["referenceOnly"]["totalTwd"]==1880 and not pending["bookingOffers"] and pending["handoff"]=="none",pending
    assert not pending["inventoryConfirmed"] and len(queries)==2
    maps=[]
    def places(route):
        maps.append(route.request.post_data_json)
        if len(maps)==2:
            route.fulfill(status=500,json={"error":"private diagnostic"})
            return
        route.fulfill(json={"ok":True,"resolvedLocation":"台中市北區一中商圈","results":[
          {"name":f"測試餐廳{i}","category":"餐廳","distanceMeters":35+i,"address":"一中街","provider":"google",
           "mapsUrl":"javascript:alert(1)" if i==1 else f"https://www.google.com/maps/search/?api=1&query={i}"}
          for i in range(10)]})
    page.route("**/api/places/search",places)
    args={"query":"附近有什麼好吃的","location":"新寶智慧酒店 台中錦新館"}
    restaurants=invoke("search_nearby","food1",args)
    assert restaurants["resultCount"]==10 and maps[0]["query"]=="美食餐廳" and maps[0]["location"]=="台中市北區一中商圈",maps
    panel=page.locator(".nubo-kiosk-response + .nubo-nearby-results")
    panel.locator("li").last.wait_for()
    assert panel.locator("li").count()==10
    assert panel.evaluate("p=>p.scrollWidth<=p.clientWidth+1 && p.getBoundingClientRect().top < innerHeight && [...p.querySelectorAll('li a')].every(a=>a.href.startsWith('https://www.google.com/maps/'))")
    if os.environ.get("FOOD_SHOT"):
        panel.screenshot(path=os.environ["FOOD_SHOT"])
    result=invoke("search_nearby","food2",args)
    assert not result["ok"] and "private" not in str(result) and len(maps)==2
    panel.locator("li").first.wait_for(state="detached")
    page.locator(".nubo-kiosk-dock a").last.click()
    panel.locator("li").last.wait_for()
    assert len(maps)==3 and panel.locator("li").count()==10
    panel.locator("button").click()
    print("PASS PMS date/price, missing nights, unready protection, 10 map links below reply, retry, shortcut",flush=True)


def run(browser, directory):
    anon = page_for(browser)
    owner = page_for(browser, owner=True)
    guest = page_for(browser, room="201")
    front = page_for(browser, room="", owner=True)
    disabled = page_for(browser, room="202")
    native = page_for(browser, room="201")
    bridge = """window.phases = [];
        window.NuboNative = {setVoicePhase(phase){ phases.push(phase); return true; }};"""
    native.add_init_script(bridge)
    native_owner = page_for(browser, owner=True)
    native_owner.add_init_script(bridge)
    native_desk = page_for(browser, room="", owner=True)
    native_desk.add_init_script(bridge)
    unpaired = page_for(browser)
    unpaired.add_init_script(bridge)
    disabled.add_init_script(bridge)
    correct = {**WEB, "X-Nubo-Voice-Room":"201"}
    assert anon.request.post(BASE + ENDPOINT, data={}, headers=WEB).status == 401
    assert guest.request.get(BASE + CONFIG).status == 401
    assert guest.request.put(BASE + CONFIG, headers=HEADERS, data={}).status == 401
    assert guest.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 403
    assert guest.request.post(BASE + ENDPOINT, headers={**correct,"X-Nubo-Voice-Room":"203"}, data={}).status == 403
    assert guest.request.post(BASE + ENDPOINT, headers={**correct,"Origin":"https://elsewhere.invalid"}, data={}).status == 403
    assert disabled.request.post(BASE + ENDPOINT, headers={**WEB,"X-Nubo-Voice-Room":"202"}, data={}).status == 403
    assert front.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 403
    assert owner.request.post(BASE + ENDPOINT, headers=correct, data={}).status == 401
    assert owner.request.post(BASE + ENDPOINT, headers=WEB, data={}).status == 400
    assert owner.request.put(BASE + CONFIG, headers=HEADERS, data={"voice":"sol"}).status == 400
    assert owner.request.put(BASE + CONFIG, headers=WEB, data={}).status == 403
    original = owner.request.get(BASE + "/api/admin/config").json()
    assert native_desk.request.get(BASE + "/api/guest-config").json()["liveVoice"] is None
    assert native.request.get(BASE + "/api/guest-config").json()["liveVoice"]["model"] == "gpt-live-1.1"
    for other in [anon, unpaired, front, native_desk, disabled]:
        other.goto(BASE + "/?room=201", wait_until="load")
        other.locator(".nubo-kiosk-dock .nubo-phone-button").wait_for()
        other.wait_for_timeout(550)
        assert not other.locator("[data-nubo-web-call]").count()
        other.close()
    print("PASS paired room and same-origin checks, no unpaired, disabled or front desk takeover on Web or X1",flush=True)
    # A saved pre-upgrade voice file must retain the exact voice/tuning.
    old = dict(voice="shimmer",enabled=True,speed=1.04,perceivedPitch=-3,brightness=2,cadence=42)
    legacy_file=directory/"nubo-web-voice.json"
    legacy_file.write_text(json.dumps(dict(settings=old,revision=91)))
    restored=owner.request.get(BASE+CONFIG).json()
    assert restored["revision"]==91 and all(restored["settings"][k]==v for k,v in old.items())
    assert list(restored["settings"]["delivery"].values())==[0]*8
    legacy_file.unlink()
    owner.goto(LINK)
    owner.get_by_label("共用聲線", exact=True).wait_for()
    # Count audible pulses in the actual browser-decoded asset. A single play
    # event alone cannot verify how many rings are in the clip.
    pulses = owner.evaluate("""async () => {
        const response = await fetch('/audio/nubo-live-ring-1500-700.mp3');
        const decoder = new OfflineAudioContext(1, 1, 24000);
        const audio = await decoder.decodeAudioData(await response.arrayBuffer());
        const samples = audio.getChannelData(0);
        const spans = [];
        let active = false;
        for (let i = 0; i < samples.length; i += 480) {
            const on = samples.subarray(i, i + 480).some(x => Math.abs(x) > 0.02);
            if (on && !active) spans.push([i / 24, 0]);
            if (on) spans[spans.length - 1][1] += 20;
            active = on;
        }
        return spans;
    }""")
    assert len(pulses) == 2 and all(1460 <= ms <= 1540 for _, ms in pulses), pulses
    assert 660 <= pulses[1][0] - sum(pulses[0]) <= 740, pulses
    print("PASS decoded dial pulses in ms", pulses, flush=True)
    assert owner.get_by_label("共用語音核心").input_value() == "gpt-live-1.1"
    assert owner.get_by_label("共用聲線", exact=True).input_value() == "marin"
    assert owner.locator("#web-voice input").evaluate_all("xs=>xs.slice(0,12).map(x=>x.value)") == ["1.09","22","3","56"]+["0"]*8
    additions=["cedar","coral","sage","ash","echo","willow"]
    voices=owner.locator("#web-voice [aria-label=共用聲線] option").evaluate_all("xs=>xs.map(x=>x.value)")
    assert voices[:9]==["gleam","marin","shimmer"]+additions
    assert len(set(voices))==48 and "bailin" in voices and "tanyang" in voices
    assert guest.request.post(BASE+CONFIG+"/preview",headers=HEADERS,data={}).status==401
    assert owner.request.post(BASE+CONFIG+"/preview",headers=HEADERS,data={"sample":"arbitrary"}).status==400
    assert owner.get_by_role("button",name="試聽迎賓語",exact=False).is_visible()
    assert not owner.locator("#web-voice details[data-block=delivery]").evaluate("e=>e.open")
    assert "試講" not in owner.locator("body").inner_text()
    assert owner.evaluate("document.documentElement.scrollWidth<=innerWidth")
    if os.environ.get("WEB_SCREENSHOT"):
        owner.locator("#web-voice").screenshot(path=os.environ["WEB_SCREENSHOT"])
    assert not (directory/"settings").exists()
    print("PASS screenshot defaults, explicit preview only, no calls from settings", flush=True)
    native_owner.goto(BASE + "/admin#web-voice")
    native_owner.get_by_label("共用聲線",exact=True).wait_for()
    assert native_owner.get_by_label("共用語音核心").input_value() == "gpt-live-1.1"
    assert native_owner.get_by_label("共用聲線",exact=True).input_value() == "marin"
    status = page_for(browser,room="201")
    status.add_init_script(bridge)
    status.goto(BASE + "/?native=android-v12")
    status.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    status.wait_for_timeout(550)
    status.locator(".nubo-release-entry").click(click_count=5)
    status.wait_for_url(BASE + "/smart-home")
    card = status.get_by_role("region",name="客房語音")
    card.get_by_text("Marin · 自然女聲",exact=True).wait_for()
    assert "GPT-Live-1.1" in card.inner_text(),card.inner_text()
    assert status.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if os.environ.get("X1_SCREENSHOT"):
        status.screenshot(path=os.environ["X1_SCREENSHOT"])
    errors, writes = [], []
    page = native
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("request",lambda r:writes.append(r.url) if r.method!="GET" else None)
    # Negotiate real SDP and media tracks. Simulate the provider event stream
    # independently of the network so this also runs in sandboxes without UDP.
    rtc = """
        window.dialEvents = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          if (this.src.endsWith('/audio/nubo-live-ring-1500-700.mp3')) {
            window.dialAudio = this;
            dialEvents.push('play');
            this.addEventListener('ended',()=>dialEvents.push('end'),{once:true,capture:true});
          }
          return play.call(this);
        };
        const request = window.fetch;
        window.fetch = function(url,...rest) {
          if (url==='/api/web-voice' && rest[0]?.method==='POST') {
            window.offerAt = dialAudio.currentTime;
            dialEvents.push('offer');
          }
          return request.call(this,url,...rest);
        };
        window.commands = [];
        window.emit = event => window.channel.onmessage({data:JSON.stringify(event)});
        const NativePC = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePC {
          // Deterministic level samples also work in CI without a UDP route.
          async getStats() {
            return new Map([["remote",{id:"remote",type:"inbound-rtp",kind:"audio",audioLevel:window.testLevel ?? 0}]]);
          }
          createDataChannel(name) {
            super.createDataChannel(name);
            window.channel = {
              label:name, readyState:"connecting",
              send(data) {
                window.command = JSON.parse(data).type;
                window.commands.push(JSON.parse(data));
                if (window.command === 'session.close') {
                  this.onmessage({data:JSON.stringify({type:'session.closed'})});
                }
              },
              close() { this.readyState = "closed"; }
            };
            return window.channel;
          }
          async setRemoteDescription(answer) {
            window.mediaAfterDial = dialEvents.at(-1) === 'end';
            await super.setRemoteDescription(answer);
            window.channel.readyState = "open";
            window.channel.onmessage({data:JSON.stringify({type:'session.started'})});
          }
        };
        const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async opts => {
          const stream = await gum(opts);
          window.localMic = stream.getAudioTracks()[0];
          return stream;
        };"""

    peer = browser.new_page()
    peer.goto(BASE + "/api/admin/session")

    def answer(route):
        if route.request.method == "PATCH":
            return route.continue_()
        body = route.request.post_data_json
        assert set(body) == {"language","sdp"}
        assert route.request.headers["x-nubo-voice-room"] == "201"
        (directory / "answer").write_text(peer.evaluate(ANSWER, body["sdp"]))
        route.continue_()

    for client in (guest,native):
        client.add_init_script(rtc)
        client.route("**" + ENDPOINT, answer)
        client.goto(BASE + ("/?native=android-v12" if client==native else "/"),wait_until="load")
        client.locator("[data-nubo-web-call] .nubo-kiosk-dock .nubo-phone-button").wait_for()
        client.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
        client.wait_for_load_state("load")
    assert guest.evaluate("!('NuboNative' in window)")
    assert native.evaluate("!!window.NuboNative")
    page.wait_for_function("document.documentElement.dataset.nuboRoom === '201'")
    button = page.locator("[data-nubo-web-call] .nubo-kiosk-dock .nubo-phone-button")
    button.wait_for()
    def tap_orb(client):
        box = client.locator(".nubo-kiosk-orb-action").bounding_box()
        client.mouse.click(box["x"] + box["width"]/2, box["y"] + box["height"]/2)
    tap_orb(page)
    page.wait_for_timeout(650)
    assert page.evaluate("dialEvents.length === 0")
    assert not page.evaluate("!!window.localMic")
    assert not (directory/"settings").exists()
    for client in (page, guest):
        assert "2.01.4V" in client.locator(".nubo-release-entry").inner_text()
    def pick(client,code):
        client.locator(".nubo-kiosk-language > button").click()
        menu=client.locator("#nubo-kiosk-language-options")
        menu.wait_for()
        assert menu.locator("button").count()==7
        assert "台語" in menu.locator("button").nth(2).inner_text()
        assert menu.evaluate("e=>e.getBoundingClientRect().right<=innerWidth && e.getBoundingClientRect().bottom<=innerHeight")
        if os.environ.get("TAIGI_SHOT") and code=="nan-TW":
            client.screenshot(path=os.environ["TAIGI_SHOT"])
        target = menu.locator("button").first if code=="auto" else menu.locator('button[lang="'+code+'"]')
        target.click()
        menu.wait_for(state="detached",timeout=5000)
    for client in (page,guest):
        pick(client,"nan-TW")
        assert "台語" in client.locator(".nubo-kiosk-language > button").inner_text()
        assert client.locator(".nubo-concierge").get_attribute("data-voice-language")=="nan"
        pick(client,"auto")
        assert "繁中" in client.locator(".nubo-kiosk-language > button").inner_text()
    print("PASS Traditional Chinese, Taiwanese and four other languages in Web and X1 menus",flush=True)
    button.click()
    page.wait_for_function("window.dialAudio?.currentTime > 0.1 && window.localMic?.readyState==='live'")
    button.click()
    page.wait_for_function("dialAudio.paused && localMic.readyState==='ended'")
    assert page.evaluate("dialEvents") == ["play"] and not (directory/"settings").exists()
    page.evaluate("window.dialEvents=[]")
    print("PASS hang up during dial stops guest sound and mic without opening a session",flush=True)
    button.click()
    page.wait_for_function("window.channel?.readyState==='open' && document.querySelector('[data-nubo-web-call] audio').srcObject")
    tap_orb(page)
    assert page.evaluate("localMic.readyState==='live' && channel.readyState==='open' && commands.length===0")
    two_rings = ["play","offer","end"]
    assert page.evaluate("offerAt >= 1.5 && offerAt < 3.7 && mediaAfterDial")
    assert page.evaluate("dialEvents") == two_rings, page.evaluate("dialEvents")
    session = json.loads((directory / "settings").read_text())
    assert session["model"] == "gpt-live-1.1" and session["audio"] == {"output":{"voice":"marin"}}
    assert all(v in session["instructions"] for v in ["1.09","音高 22","明亮度 3","頓挫感 56","NUBO"])
    assert "說話風格微調" not in session["instructions"]
    assert session["store"] is False and "welcome ONLY" in session["instructions"]
    assert "wake_policy" not in session and len(session["input"])==1
    assert "<say>您好，歡迎來到新寶智慧酒店，我是您的智慧管家 NUBO，請問需要什麼服務呢？</say>" in session["input"][0]["content"][0]["text"]
    assert "裝置已處理開場" not in session["instructions"]
    assert "session.instructions.append" not in session["client"]["data_channel"]["allowed_client_events"]
    for _ in range(60):
        if (directory/"side_ready").exists(): break
        time.sleep(.05)
    assert (directory/"side_ready").exists()
    assert "一秒內" in session["instructions"] and "先讓對方說完" in session["instructions"]
    page.wait_for_timeout(350)
    assert not (directory/"language").exists()
    print("PASS automatic switches do not inject a second instruction into speech",flush=True)
    tools = [t["name"] for t in session["delegation"]["responses"]["tools"]]
    assert "end_voice_call" in tools
    assert "pms_check_availability" in tools and "show_room_photos" in tools and "get_weather" in tools
    assert not {"google_home_light","gmail_search","open_desktop_app","device_setting"}.intersection(tools)
    def switch_language(client, parts, locale):
        client.evaluate("""parts=>parts.forEach(delta=>emit({type:'session.input_transcript.delta',delta}))""",parts)
        client.wait_for_function("locale=>document.documentElement.lang===locale",arg=locale,timeout=850)
        client.evaluate("""()=>emit({type:'session.output_transcript.delta',delta:'…'})""")
    page.evaluate("""() => {
        emit({type:'session.input_transcript.delta',delta:'おはよう'});
        emit({type:'session.input_transcript.delta',delta:'ございます',event_id:'one'});
        emit({type:'session.input_transcript.delta',delta:'ございます',event_id:'one'});
    }""")
    page.get_by_text("おはようございます",exact=True).wait_for()
    page.get_by_text("お客様の発話",exact=True).wait_for()
    page.evaluate("""()=>emit({type:'session.output_transcript.delta',delta:'おは'})""")
    page.wait_for_timeout(300)
    assert page.locator(".nubo-kiosk-stage").get_attribute("data-phase")=="listening"
    page.evaluate("window.testLevel=.08")
    page.locator('.nubo-kiosk-stage[data-phase="speaking"]').wait_for(timeout=1100)
    page.wait_for_timeout(1550)
    assert page.locator(".nubo-kiosk-stage").get_attribute("data-phase")=="speaking"
    page.evaluate("window.testLevel=0")
    page.locator('.nubo-kiosk-stage[data-phase="listening"]').wait_for(timeout=1000)
    assert not (directory/"language").exists()
    switch_language(page,["私","はリー","ですね"],"ja")
    switch_language(page,["201"],"ja")
    switch_language(page,["Hello, I'm Lee"],"en")
    receipts=[]
    def drop_confirmation(route):
        event=route.request.post_data_json
        if event["metric"]=="stay":
            receipts.append(event["event"])
            if len(receipts)==1:
                assert route.fetch().ok
                route.fulfill(status=503,body="")
                return
        route.continue_()
    page.route("**/api/voice-usage",drop_confirmation)
    switch_language(page,["請問幾點退房"],"zh-Hant-TW")
    for _ in range(100):
        report=owner.request.get(BASE+"/api/admin/usage").json()
        counts=[d["counts"] for d in report["days"] if d["room"]=="201"]
        if counts and counts[0].get("stay")==1 and len(receipts)>1:break
        page.wait_for_timeout(60)
    assert counts and counts[0].get("call")==1 and counts[0].get("stay")==1,counts
    assert counts[0].get("offer")==1 and counts[0].get("heard")==1,counts
    assert len(receipts)==2 and receipts[0]==receipts[1],receipts
    assert "幾點退房".encode() not in b"".join(p.read_bytes() for p in directory.glob("nubo-usage-v2.sqlite*"))
    assert page.evaluate("localStorage.getItem('nubo_question_history_v1')") is None
    print("PASS live speech to room dashboard with only category and call counts",flush=True)
    def follow_taigi(client):
        client.evaluate("""()=>{for(const delta of ['今仔','日敢有空房？']) emit({type:'session.input_transcript.delta',delta})}""")
        client.wait_for_function("document.querySelector('.nubo-concierge').dataset.voiceLanguage==='nan'",timeout=850)
        assert "台語" in client.locator(".nubo-kiosk-language > button").inner_text()
        assert client.evaluate("document.documentElement.lang==='zh-Hant-TW'")
        client.evaluate("""()=>emit({type:'session.output_transcript.delta',delta:'恁幾位？'})""")
        switch_language(client,["201"],"zh-Hant-TW")
        assert "台語" in client.locator(".nubo-kiosk-language > button").inner_text()
        switch_language(client,["English, please."],"en")
        switch_language(client,["請問幾點退房？"],"zh-Hant-TW")
        assert "繁中" in client.locator(".nubo-kiosk-language > button").inner_text()
    follow_taigi(page)
    with page.expect_response(lambda r: r.request.method=="PATCH" and r.url.endswith(ENDPOINT)) as patched:
        pick(page,"nan-TW")
    assert patched.value.status==204
    assert "Taiwanese Hokkien" in json.loads((directory/"last_hint").read_text())["content"]
    change=patched.value.request.post_data_json
    assert owner.request.patch(BASE+ENDPOINT,headers=WEB,data=change).status==409
    assert owner.request.patch(BASE+ENDPOINT,headers=WEB,data={**change,"language":"arbitrary text"}).status==400
    pick(page,"auto")
    assert "Resume following" in json.loads((directory/"last_hint").read_text())["content"]
    print("PASS in-call Taigi and auto on the same connection, owner isolation and language allowlist",flush=True)
    assert page.evaluate("commands.length===0 && dialEvents.length===3")
    print("PASS X1 Japanese introduction, neutral number, English, Mandarin before speech flush",flush=True)
    page.evaluate("""() => {
        emit({type:'session.input_transcript.delta',delta:'請問幾點退房'});
        emit({type:'session.output_transcript.delta',delta:'上午十一點退房。'});
    }""")
    page.get_by_text("上午十一點退房。", exact=True).wait_for()
    page.evaluate("""() => {
        const event = (name,id,args) => emit({type:'response.event',event:{
            type:'response.output_item.done',item:{type:'function_call',call_id:id,name,arguments:JSON.stringify(args)}}});
        event('get_guest_guide','guide',{topic:'self_checkin'});
        event('get_guest_guide','guide',{topic:'self_checkin'});
        event('open_desktop_app','private',{});
        event('google_home_light','light',{action:'on',room:'202'});
    }""")
    page.wait_for_function("commands.filter(x=>x.type==='response.item.create').length===3")
    results=page.evaluate("Object.fromEntries(commands.filter(x=>x.item).map(x=>[x.item.call_id,JSON.parse(x.item.output).ok]))")
    assert results=={"guide":True,"private":False,"light":False},results
    assert page.evaluate("commands.filter(x=>x.type==='response.create').length===3")
    print("PASS normal home call, browser SDP, server-selected Marin, greeting, captions, tool isolation and deduplication",flush=True)
    assert page.evaluate("phases.includes('connecting') && phases.includes('listening') && phases.includes('speaking')")
    concierge_checks(page)
    owner.get_by_label("共用聲線",exact=True).select_option("gleam")
    for name,value in [("語速","1.02"),("感知音高","15"),("明亮度","4"),("頓挫感","72")]:
        owner.locator("#web-voice").get_by_label(name,exact=True).fill(value)
    owner.locator("#web-voice details[data-block=delivery] summary").click()
    advanced=owner.locator("#web-voice details[data-block=delivery]")
    levels=["2","-1","2","-2","1","1","2","2"]
    for i,value in enumerate(levels):
        advanced.locator("input").nth(i).fill(value)
    assert owner.evaluate("document.documentElement.scrollWidth<=innerWidth")
    if os.environ.get("ADV_SCREENSHOT"):
        advanced.screenshot(path=os.environ["ADV_SCREENSHOT"])
    with owner.expect_response(lambda r: r.url.endswith(CONFIG) and r.request.method=="PUT") as change:
        owner.get_by_text("儲存並同步至 X1 和網頁版",exact=True).click()
    assert change.value.ok and change.value.json()["settings"]["voice"]=="gleam"
    assert original==owner.request.get(BASE+"/api/admin/config").json()
    status.evaluate("window.dispatchEvent(new Event('nubo:native-foreground'))")
    card.get_by_text("Sol 風格 · Gleam 美式女聲",exact=True).wait_for()
    assert all(v in card.inner_text() for v in ["1.02","15","4","72"])
    native_owner.evaluate("window.dispatchEvent(new Event('focus'))")
    native_owner.wait_for_function("document.querySelector('[aria-label=共用聲線]').value === 'gleam'")
    assert native_owner.locator("#web-voice input").evaluate_all("xs=>xs.slice(0,12).map(x=>x.value)") == ["1.02","15","4","72"]+levels
    assert "溫柔度 更柔和" in card.inner_text() and "回答詳細程度 更詳細" in card.inner_text()
    page.wait_for_timeout(2400)
    assert page.evaluate("window.localMic?.readyState==='live' && window.channel?.readyState==='open'")
    def check_staff_voice(client):
        seen=[]
        def local_receipt(route):
            seen.append(route.request.post_data_json)
            route.fulfill(json={"ok":True,"sent":True})
        client.route("**/api/notify/*",local_receipt)
        def turn(parts):
            client.evaluate("""parts=>{
              for(const delta of parts)emit({type:'session.input_transcript.delta',delta});
              emit({type:'session.output_transcript.delta',delta:'收到'});
            }""",parts)
        turn(["請問幾點可以入住"])
        turn(["我要訂房，","不用了"])
        turn(["我要訂","房"])
        turn(["請幫我送兩條毛巾"])
        turn(["我要 check in"])
        for _ in range(50):
            if len(seen)>=3:break
            client.wait_for_timeout(50)
        assert sorted(n["kind"] for n in seen)==["amenity","booking","checkin"],seen
        assert next(n for n in seen if n["kind"]=="amenity")["items"]==[{"name":"毛巾","amount":2}]
        assert len(set(n["callId"] for n in seen))==1
        assert all(n["via"]=="voice" and "transcript" not in n and "issue" not in n for n in seen)
        # The model's late tool call must reuse the finished turn's receipt.
        client.evaluate("""()=>emit({type:'response.event',event:{
          type:'response.output_item.done',item:{type:'function_call',name:'notify_arrival_intent',call_id:'staffcheck',
          arguments:JSON.stringify({intent:'checkin',transcript:'我要 check in'})}}})""")
        client.wait_for_function("commands.some(c=>c.item?.call_id==='staffcheck')",timeout=4500)
        assert client.evaluate("JSON.parse(commands.find(c=>c.item?.call_id==='staffcheck').item.output).sent")
        assert len(seen)==3,seen
        client.unroute("**/api/notify/*",local_receipt)
    check_staff_voice(page)
    print("PASS X1 completed guest turns trigger three staff requests without a model tool",flush=True)
    page.evaluate("window.micBefore = localMic")
    button.click()
    page.wait_for_function("!window.micBefore || (window.micBefore.readyState==='ended' && window.command==='session.close')")
    page.wait_for_load_state("load")
    assert page.evaluate("window.micBefore?.readyState==='ended'")
    button.wait_for()
    button.click()
    page.wait_for_function("window.channel?.readyState==='open'")
    assert json.loads((directory/"settings").read_text())["audio"]["output"]["voice"] == "gleam"
    button.click()
    page.wait_for_function("window.localMic?.readyState==='ended' && window.command==='session.close'")
    assert page.evaluate("phases.at(-1)==='idle'")
    x1_session=json.loads((directory/"settings").read_text())
    assert all(v in x1_session["instructions"] for v in ["1.02","音高 15","明亮度 4","頓挫感 72"])
    assert all(v in x1_session["instructions"] for v in ["更柔和","稍微客觀","更富有情感","句間停頓更短","台灣口音稍微明顯","稍微活潑","更正式","一般回答更詳細"])
    web_button = guest.locator("[data-nubo-web-call] .nubo-kiosk-dock .nubo-phone-button")
    web_button.click()
    guest.wait_for_function("window.channel?.readyState==='open'")
    assert guest.evaluate("dialEvents") == two_rings, guest.evaluate("dialEvents")
    assert page.evaluate("dialEvents") == two_rings * 2
    assert guest.evaluate("mediaAfterDial") and page.evaluate("mediaAfterDial")
    print("PASS Web, X1 and redial prepare Live during ringing and connect media after both pulses", flush=True)
    assert json.loads((directory/"settings").read_text()) == x1_session
    switch_language(guest,["Hel","lo"],"en")
    switch_language(guest,["こんにちは"],"ja")
    switch_language(guest,["你好"],"zh-Hant-TW")
    follow_taigi(guest)
    assert guest.evaluate("commands.length===0 && dialEvents.length===3")
    check_staff_voice(guest)
    print("PASS Web completed guest turns and cancellations",flush=True)
    print("PASS Web English first turn and mid-call switches without a new offer or extra reply",flush=True)
    concierge_checks(guest)
    guest.evaluate("""() => {
        emit({type:'session.output_transcript.delta',delta:'再見！'});
        emit({type:'session.input_transcript.delta',delta:'沒事了'});
        emit({type:'session.input_transcript.delta',delta:'嗎？我還有問題'});
    }""")
    guest.wait_for_timeout(1500)
    assert guest.evaluate("channel.readyState==='open' && localMic.readyState==='live'")
    guest.evaluate("""() => {
        emit({type:'session.input_transcript.delta',delta:'Bye'});
        emit({type:'session.output_transcript.delta',delta:'好的'});
        emit({type:'session.input_transcript.delta',delta:' bye!'});
    }""")
    guest.wait_for_function("window.localMic?.readyState==='ended' && window.command==='session.close'")
    assert not errors,errors
    print("PASS identical Web and X1 model, tuning and tools on next call, native phases, five-tap display and clean hang-up",flush=True)
    pick(page,"nan-TW")
    button.click()
    page.wait_for_function("window.channel?.readyState==='open'")
    taiwanese=json.loads((directory/"settings").read_text())
    assert "wake_policy" not in taiwanese and len(taiwanese["input"])==1
    opening=taiwanese["input"][0]["content"][0]["text"]
    assert "<say>恁好，歡迎來新寶智慧酒店，我是恁的智慧管家 NUBO。</say>" in opening
    assert "Hello" not in opening and "welcome ONLY" not in taiwanese["instructions"]
    assert "Never ask which language to use" in taiwanese["instructions"]
    assert "Guest selected Taiwanese Hokkien" in taiwanese["instructions"]
    assert taiwanese["audio"]==x1_session["audio"]
    button.click()
    page.wait_for_function("document.querySelector('.nubo-concierge').dataset.voiceLanguage==='zh'")
    print("PASS manual Taiwanese opening and automatic reset after hang-up",flush=True)
    for code, prefix in [("ja","こんにちは"),("ko","안녕하세요"),("vi-VN","Xin chào"),("en","Hello"),("zh-Hant-TW","您好")]:
        pick(page,code)
        button.click()
        page.wait_for_function("window.channel?.readyState==='open' && window.localMic?.readyState==='live'")
        chosen=json.loads((directory/"settings").read_text())
        assert "wake_policy" not in chosen and len(chosen["input"])==1
        opening=chosen["input"][0]["content"][0]["text"]
        assert "<say>"+prefix in opening and ("Hello" in opening)==(code=="en")
        assert chosen["audio"]==x1_session["audio"]
        button.click()
        page.wait_for_function("window.localMic.readyState==='ended' && document.querySelector('.nubo-concierge').dataset.voiceLanguage==='zh'")
    print("PASS all six manual welcome languages use the selected voice from the first word",flush=True)
    # A broken audio CDN must not prevent a call or block provider error handling.
    page.route("**/audio/nubo-live-ring-1500-700.mp3", lambda route:route.fulfill(status=404))
    (directory/"denied").touch()
    button.click()
    page.get_by_text("切換至原有聲線",exact=True).wait_for()
    assert "private provider" not in page.content() and page.evaluate("localMic.readyState==='ended'")
    page.get_by_text("切換至原有聲線",exact=True).click()
    page.locator("[data-nubo-web-call]").wait_for(state="detached")
    assert not [w for w in writes if "/admin/" in w],writes
    assert sum("/notify/" in w for w in writes)==3,writes
    (directory/"denied").unlink()
    owner.goto(BASE + "/",wait_until="load")
    owner.locator("[data-nubo-web-call]").wait_for()
    offer = {"sdp":(directory/"answer").read_text(), "settings":{"voice":"fake"}, "model":"wrong"}
    assert owner.request.post(BASE+ENDPOINT,headers=WEB,data=offer).ok
    assert json.loads((directory/"settings").read_text())["audio"]["output"]["voice"] == "gleam"
    settings = owner.request.get(BASE+CONFIG).json()["settings"]
    for voice in additions:
        requested={**settings,"voice":voice}
        assert owner.request.put(BASE+CONFIG,headers=HEADERS,data=requested).ok
        # Use a fresh local HTTP page. Successful calls issue HTTPS-only renewal cookies.
        paired=page_for(browser,room="201")
        assert paired.request.get(BASE+"/api/guest-config").json()["liveVoice"]["voice"]==voice
        for client,head in [(owner,WEB),(paired,correct)]:
            assert client.request.post(BASE+ENDPOINT,headers=head,data=offer).ok
            sent=json.loads((directory/"settings").read_text())
            assert sent["audio"]["output"]["voice"]==voice and "所選女聲" not in sent["instructions"]
            assert "一般回答更詳細" in sent["instructions"]
        paired.close()
    for bad in [{"voice":"sol"},{"delivery":{**settings["delivery"],"energy":3}},{"delivery":{"detail":-1}}]:
        assert owner.request.put(BASE+CONFIG,headers=HEADERS,data={**settings,**bad}).status==400
    # Old admin tabs that omit delivery must not wipe the newly saved controls.
    assert owner.request.put(BASE+CONFIG,headers=HEADERS,data={k:v for k,v in settings.items() if k!="delivery"}).json()["settings"]==settings
    native_owner.evaluate("window.dispatchEvent(new Event('focus'))")
    native_owner.wait_for_function("document.querySelector('[aria-label=共用聲線]').value === 'gleam'")
    native_owner.locator("#web-voice details[data-block=delivery] summary").click()
    native_owner.get_by_text("重設進階語氣",exact=True).click()
    assert native_owner.locator("#web-voice input").evaluate_all("xs=>xs.slice(0,12).map(x=>x.value)") == ["1.02","15","4","72"]+["0"]*8
    native_owner.reload()
    native_owner.get_by_label("共用聲線",exact=True).wait_for()
    print("PASS six additional voices, eight style settings, legacy file and tab, validation, reset and Web/X1 sync",flush=True)
    native_owner.get_by_label("共用語音核心").select_option("original")
    with native_owner.expect_response(lambda r:r.url.endswith(CONFIG) and r.request.method=="PUT") as saved:
        native_owner.get_by_text("儲存並同步至 X1 和網頁版",exact=True).click()
    assert saved.value.ok and owner.request.get(BASE+CONFIG).json()["settings"] == {**settings,"enabled":False}
    status.evaluate("window.dispatchEvent(new Event('nubo:native-foreground'))")
    card.wait_for(state="detached")
    # Use a fresh local HTTP context. The signed renewal is HTTPS-only.
    again = page_for(browser,room="201")
    again.add_init_script(bridge)
    rejected = again.request.post(BASE+ENDPOINT,headers=correct,data=offer)
    assert rejected.status==409, (rejected.status,rejected.text()[:100])
    assert owner.request.post(BASE+ENDPOINT,headers=WEB,data=offer).status==409
    again.goto(BASE+"/",wait_until="load")
    again.locator(".nubo-kiosk-dock .nubo-phone-button").wait_for()
    again.wait_for_timeout(450)
    assert again.locator("[data-nubo-web-call]").count()==0
    assert owner.request.put(BASE+CONFIG,data=settings,headers=HEADERS).ok
    again.locator("[data-nubo-web-call] .nubo-kiosk-dock .nubo-phone-button").wait_for()
    print("PASS provider error recovery, admin web call, client override rejection, shared disable and idle X1 reactivation",flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "nubo-room-profiles.json").write_text(json.dumps({"rooms": [
            ROOM_PROFILE, {**ROOM_PROFILE, "roomNumber": "202", "enabled": False}]}))
        (root / "mock.cjs").write_text(PROVIDER)
        env = {**os.environ, "NUBO_PUBLIC_URL": BASE, "NUBO_DATA_DIR": tmp, "OPENAI_API_KEY": "local-only",
               "NUBO_ADMIN_SESSION_SECRET": SECRET, "NUBO_ADMIN_GOOGLE_EMAIL": EMAIL,
               "GOOGLE_CLIENT_ID": "offline", "GOOGLE_CLIENT_SECRET": "offline"}
        server = subprocess.Popen(["node", "-r", str(root / "mock.cjs"), "node_modules/next/dist/bin/next",
                                   "start", "-H", "127.0.0.1", "-p", str(PORT)], env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1", PORT)):
                        break
                time.sleep(.05)
            with sync_playwright() as pw:
                b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                    args=["--no-sandbox", "--mute-audio", "--use-fake-ui-for-media-stream",
                          "--use-fake-device-for-media-stream", "--disable-dev-shm-usage",
                          "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"])
                run(b, root)
                b.close()
        finally:
            server.terminate()
            server.wait()
