"""Offline 1.85V desk tests with two simulated faces and a real local WebRTC peer."""
import os, tempfile, subprocess, time, socket, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, login, ROOM_PROFILE, EMAIL, HEADERS, page_for
from desk_avatar_browser import ANSWER, INIT

MOCK=INIT.replace('postMessage({kind,bitmap,t})','postMessage({kind,bitmap,t,mouth})').replace(
    'const faces=window.faces?[{cx:.5+.02*Math.sin(t/250),cy:.45,width:.32,height:.35,...(mouth?{gap:.02}:{})}]:[];',"""
     window.armed=(window.armed||0)+1;
     window.flip=!window.flip;
     const gap=window.flip?.18:.01;
     const faces=window.faces?[{cx:.5+.02*Math.sin(t/250),cy:.45,width:.32,height:.35,
         gap:!mouth||window.masked?undefined:window.talk?gap:.01}]:[];
     if(window.side)faces.unshift({cx:.8,cy:.46,width:.21,height:.28,gap:mouth&&window.otherTalk?gap:.01});
     if(mouth && window.opened) window.landmarks=true;
""").replace('const stream = await gum(opts);',"""
  if(!opts.audio) return gum(opts);
  const ctx=window.sourceContext=new AudioContext();
  await ctx.resume();
  const dest=ctx.createMediaStreamDestination();
  const oscillator=ctx.createOscillator(),gain=ctx.createGain();
  gain.gain.value=.16;
  oscillator.connect(gain).connect(dest);
  oscillator.start();
  const stream=dest.stream;
""").replace('  createDataChannel(label) {',"""
  addTrack(track,stream) {
    window.rawSender=track===window.mic;
    const ctx=window.sourceContext;
    const meter=ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(meter);
    const data=new Float32Array(meter.fftSize);
    window.sentPower=0;
    setInterval(()=>{
      meter.getFloatTimeDomainData(data);
      window.sentPower+=data.reduce((a,b)=>a+b*b,0)/data.length;
    },25);
    return super.addTrack(track,stream);
  }
  createDataChannel(label) {
""")

def check(b):
    endpoint=BASE+"/api/desk-face/auto-wake"
    owner=page_for(b,owner=True)
    assert owner.request.get(endpoint).json()['micMode']=='normal'
    assert owner.request.put(endpoint,headers=HEADERS,data={'micMode':'on'}).status==400
    assert owner.request.put(endpoint,headers=HEADERS,data={'micMode':'strict','enabled':True}).status==400
    assert owner.request.put(endpoint,data={'micMode':'normal'}).status==403
    room=page_for(b,room='201')
    assert room.request.get(endpoint).status==403
    room.close()
    owner.goto(BASE+'/admin#desk-face',wait_until='domcontentloaded')
    selector=owner.get_by_role("combobox",name="櫃檯收音模式")
    owner.wait_for_function("""document.querySelector('[aria-label="櫃檯收音模式"]')?.value==='normal'""")
    def select(mode):
        with owner.expect_response(lambda r:r.url==endpoint and r.request.method=="PUT") as res:
            selector.select_option(mode)
        assert res.value.ok and owner.request.get(endpoint).json()['micMode']==mode
    select('smart')
    assert owner.request.put(endpoint,headers=HEADERS,data={'enabled':True}).json()['enabled']
    print("PASS normal default, explicit admin opt-in and paired-device scope")
    for mode in ['smart','strict','normal']:
        if mode=='normal':select(mode)
        peer=b.new_page()
        peer.goto(BASE+'/api/admin/session')
        page=page_for(b)
        page.context.grant_permissions(['microphone','camera'],origin=BASE)
        login(page.context,"nubo_guest_device",{"id":"mock-desk","room":None})
        assert page.request.put(endpoint,headers=HEADERS,data={'micMode':'normal'}).status==401
        page.add_init_script(MOCK)
        def answer(route):
            sdp=peer.evaluate(ANSWER,route.request.post_data_json['sdp'])
            route.fulfill(status=200,content_type='application/sdp',body=sdp)
        page.route('**/api/web-voice',answer)
        page.goto(BASE+'/?avatar=orb',wait_until='domcontentloaded')
        page.wait_for_function("window.armed>=5",polling=100,timeout=18000)
        print("armed",mode)
        assert page.evaluate('micCount===0 && !window.landmarks')
        page.evaluate('window.faces=window.side=window.otherTalk=true')
        page.wait_for_function("opened===1 && micCount===1",polling=100,timeout=18000)
        peer.wait_for_function("other.connectionState==='connected'",polling=100)
        peer.evaluate("""async()=>{
          const el=window.audio=new Audio();
          el.srcObject=new MediaStream([other.getReceivers()[0].track]);
          await el.play();
          const ctx=window.recvContext=new AudioContext();
          await ctx.resume();
          const meter=ctx.createAnalyser();
          ctx.createMediaStreamSource(el.srcObject).connect(meter);
          const data=new Float32Array(meter.fftSize);
          window.recvPower=0;
          setInterval(()=>{
            meter.getFloatTimeDomainData(data);
            window.recvPower+=data.reduce((a,b)=>a+b*b,0)/data.length;
          },25);
          window.energy=async()=>{
            for (const row of (await other.getStats()).values())
              if(row.type==='inbound-rtp'&&row.kind==='audio')
                return [recvPower,row.totalSamplesDuration||0];
            return [0,0];
          }
        }""")
        def energy(label,loud):
            page.wait_for_timeout(620)
            local=page.evaluate('sentPower')
            before=peer.evaluate('energy()')
            page.wait_for_timeout(780)
            after=peer.evaluate('energy()')
            val=after[0]-before[0]
            sent=page.evaluate('sentPower')-local
            print(mode,label,'sender',round(sent,7),'receiver',round(val,7))
            assert after[1]-before[1]>.4
            # WebRTC can synthesize low-level comfort noise on the receiving side.
            assert sent>.05 if loud else sent<.0000001
            assert val>.01 if loud else val<.0001
        assert not page.evaluate("rawSender")  # one bounded post-gate track even for normal mode
        btn=page.get_by_role('button',name='按住說話')
        assert btn.count()==int(mode=='smart')
        if mode=='normal':
            assert page.locator('[data-desk-mic]').count()==0
            energy("unfiltered speech after initial handoff",True)
            assert not page.evaluate("window.landmarks")
        else:
            page.locator('[data-desk-mic="'+mode+'"]').wait_for()
            energy("only the bystander is moving",False)
            page.evaluate("window.otherTalk=false;window.talk=true")
            page.locator('[data-desk-status=passing]').wait_for()
            energy("primary moving",True)
            page.evaluate("say('input','你好',0,500)")
            if mode=='smart':
                select('strict')  # must not change this open call
                page.evaluate("window.masked=true;window.talk=false")
                page.locator('[data-desk-status=unavailable]').wait_for()
                energy("masked, button up",False)
                btn.hover()
                page.mouse.down()
                page.locator('[data-desk-status=held]').wait_for()
                energy("masked, holding",True)
                page.mouse.up()
                energy("released",False)
                page.evaluate('window.otherTalk=window.departed=true;window.faces=false')
                page.wait_for_function("closes===1 && mic.readyState==='ended'",polling=100,timeout=9000)
                ms=page.evaluate('closeMs-emptyStart')
                print('PASS bystander remains, primary absent, hang-up ms',ms)
                assert 5980<=ms<=6650
                page.wait_for_timeout(1450)
                assert page.evaluate('opened===1')
            else:
                page.evaluate('window.otherTalk=true')
                page.locator('[data-desk-status=ambiguous]').wait_for()
                energy('simultaneous movement',False)
        page.close()
        peer.close()
    print('PASS smart, strict, normal WebRTC audio')
if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[ROOM_PROFILE]}))
        env={**os.environ,"RAILWAY_ENVIRONMENT_NAME":"production","NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
             "GOOGLE_CLIENT_ID":"offline","GOOGLE_CLIENT_SECRET":"offline",
             "NUBO_DESK_V5_ROLLOUT":"1.82V","PORT":str(PORT),"NUBO_BIND_HOST":"127.0.0.1"}
        server=subprocess.Popen(["node","scripts/start-next.cjs"],env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1",PORT)): break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                  args=["--mute-audio","--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",
                  "--disable-dev-shm-usage","--enable-unsafe-swiftshader","--use-angle=swiftshader",
                  "--autoplay-policy=no-user-gesture-required","--allow-loopback-in-peer-connection",
                  "--disable-features=WebRtcHideLocalIpsWithMdns"])
                try: check(b)
                finally: b.close()
        finally:
            server.terminate()
            server.wait(timeout=12)
