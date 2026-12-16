"""Post-trigger latency test using real Chromium audio, a synthetic detector
event and microphone, a loopback WebRTC peer, and an offline Live provider."""
from pathlib import Path
import os, json, tempfile, time, subprocess, socket, statistics
from playwright.sync_api import sync_playwright
from room_voice_browser import BASE, SECRET, PORT, EMAIL, ROOM_PROFILE, HEADERS, login, page_for
from desk_avatar_browser import INIT, ANSWER

PROVIDER="""
const fs=require('fs'), dir=process.env.NUBO_DATA_DIR, send=global.fetch;
global.fetch=async (input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url);
 if(url.hostname==='127.0.0.1')return send(input,init);
 if(url.hostname!=='api.openai.com'||url.pathname!=='/v1/live/sessions')throw Error("offline");
 const {session}=JSON.parse(init.body);
 fs.writeFileSync(dir+"/mode",JSON.stringify([session.wake_policy?.type||null,!!session.input]));
 await new Promise(r=>setTimeout(r,Number(fs.readFileSync(dir+"/delay","utf8"))));
 return Response.json({session:{},transport:{type:"webrtc",sdp:fs.readFileSync(dir+"/answer","utf8")}});
};
"""
INSTRUMENT=INIT.replace('const stream = await gum(opts);',"""
  if(!opts.audio)return gum(opts);
  const ctx=window.ctx??=new AudioContext();
  await ctx.resume();
  const dest=window.dest=ctx.createMediaStreamDestination();
  const gain=ctx.createGain();gain.gain.value=.0006;
  const quiet=ctx.createOscillator();quiet.connect(gain).connect(dest);quiet.start();
  const stream=dest.stream;
""")+"""
window.plays=[];
window.hits=[];
window.tone=(hz,delay,duration)=>{
 const g=ctx.createGain(), o=ctx.createOscillator();
 o.frequency.value=hz;g.gain.value=.18;
 o.connect(g).connect(dest);
 o.start(ctx.currentTime+delay);o.stop(ctx.currentTime+delay+duration);
};
window.addEventListener('nubo-voice-phase',e=>{
 if(e.detail.phase==='connecting') hits.push(performance.now());
});
const nativeStart=AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start=function(...args){
 if(this.buffer?.duration>4)plays.push({at:performance.now(),duration:args[2]});
 return nativeStart.apply(this,args);
};
const previousWorker=window.Worker;
window.Worker=class {
 constructor(url,...rest){
  if(!String(url).includes('room-wake-v1/detector'))return new previousWorker(url,...rest);
  window.detector=this;
 }
 postMessage(d){
  if(d.matches)return setTimeout(()=>this.onmessage({data:{state:'ready',paths:32}}),5);
  if(d.reset){this.id=d.id;return;}
  if(d.samples)this.onmessage({data:{id:d.id,state:'next'}});
 }
 terminate(){}
 fire(){
  window.hit=performance.now();
  this.onmessage({data:{state:'hit',id:this.id}});
 }
};
"""
# Observe the stream on the real HTML player, downstream of the welcome
# graph. Never substitute the reading that animates the avatar for playback.
DESK_OUTPUT="""
const proto=HTMLMediaElement.prototype;
const oldPlay=proto.play;
window.playerHistory=[];window.shared=false;
window.localPeak=window.remotePeak=0;
window.welcomeStarted=0;
proto.play=function(...args){
  if(this.tagName!=='AUDIO'||!this.srcObject||!this.closest('[data-nubo-web-call]'))
    return oldPlay.apply(this,args);
  const track=this.srcObject.getAudioTracks()[0];
  const local=window.opened===0 && !window.tried;
  window.tried=true;
  window.playerHistory.push(local?'local':'remote');
  if(local){
    window.callSpeaker=this;
    window.welcomeTrack=track;
    if(window.caseName==='reject')return Promise.reject(new Error('blocked test'));
    if(window.caseName==='stall')return new Promise(()=>{});
  }else window.shared=window.callSpeaker===this;
  const el=this;
  return oldPlay.apply(this,args).then(()=>{
    const tap=ctx.createMediaStreamSource(el.srcObject);
    const a=ctx.createAnalyser(), data=new Float32Array(1024);
    tap.connect(a);
    const t=setInterval(()=>{
      if(el.paused||!el.srcObject||el.srcObject.getAudioTracks()[0]!==track){
        clearInterval(t);tap.disconnect();return;
      }
      if(el.muted||!el.volume||el.currentTime===0)return;
      a.getFloatTimeDomainData(data);
      const power=Math.sqrt(data.reduce((a,b)=>a+b*b,0)/data.length);
      if(local){
        if(power>.005&&!window.welcomeStarted)window.welcomeStarted=performance.now();
        window.localPeak=Math.max(window.localPeak,power);
      }else window.remotePeak=Math.max(window.remotePeak,power);
    },10);
  });
};
"""
# Inspect the received frequency order without sending any sample outside loopback.
RECV="""
async () => {
 const c=new AudioContext(); await c.resume();
 const el=window.ear=new Audio();
 el.srcObject=new MediaStream([other.getReceivers()[0].track]);
 void el.play();
 const node=c.createMediaStreamSource(el.srcObject);
 const a=c.createAnalyser(); a.fftSize=1024; a.smoothingTimeConstant=0;
 node.connect(a);const data=new Float32Array(a.frequencyBinCount);
 window.seq=[]; window.rctx=c;
 setInterval(()=>{
  a.getFloatFrequencyData(data);
  const peak=Math.max(...data);
  if(peak<-39)return;
  const hz=c.sampleRate*data.indexOf(peak)/a.fftSize;
  const tag=[470,940,1410].find(x=>Math.abs(hz-x)<70);
  if(tag && tag!==seq.at(-1))seq.push(tag);
 },12);
}
"""
def run(b,root):
    owner=page_for(b,owner=True)
    assert owner.request.put(BASE+'/api/desk-face/auto-wake',headers=HEADERS,data={'enabled':True}).ok
    assert owner.request.put(BASE+'/api/admin/config',headers=HEADERS,data={'roomWakeEnabled':True,'roomWakePhrase':'ok nubo','wakeWords':['ok nubo']}).ok
    def sample(room,scenario):
        page=page_for(b,room=room)
        if room: login(page.context,'nubo_guest_device',{'id':'instant-'+room,'room':room})
        if not room: login(page.context,'nubo_guest_device',{'id':'test-desk','room':None})
        page.add_init_script(INSTRUMENT)
        if not room:
            page.add_init_script("window.caseName="+json.dumps(scenario)+";"+DESK_OUTPUT)
        page.context.grant_permissions(['microphone','camera'],origin=BASE)
        page.route('**/api/desk-avatar/v5*',lambda r:r.fulfill(content_type='text/html',body="<script>window.onmessage=e=>e.ports[0].postMessage('ready')</script>"))
        if scenario=='missing': page.route('**/audio/*welcome*',lambda r:r.fulfill(status=404))
        if scenario=='unsupported': page.add_init_script("window.AudioWorkletNode=undefined;")
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)[:140]))
        peer=b.new_page()
        peer.goto(BASE+'/api/admin/session')
        offers=[]
        def answer(route):
            assert route.request.headers.get("x-nubo-desk-speaker")==("call-player-v1" if not room else None)
            offers.append(route.request.headers.get("x-nubo-opening","cloud"))
            if scenario=='cancel':
                return route.continue_()
            (root/'answer').write_text(peer.evaluate(ANSWER,route.request.post_data_json['sdp']))
            peer.evaluate(RECV)
            route.continue_()
        page.route('**/api/web-voice',answer)
        page.bring_to_front()
        page.goto(BASE+'/?voiceTiming=1'+('&avatar=orb' if room else ''),wait_until="domcontentloaded")
        page.locator('[data-instant-response="2.2"]').wait_for(state='attached')
        if room: page.locator('[data-room-wake="ready"]').wait_for()
        else: page.wait_for_timeout(800)
        assert not offers
        (root/'delay').write_text("1800" if scenario in ['speech','talk','slow','cancel'] else "310")
        if room:
            page.evaluate("""scenario=>{
              detector.fire();
              if(scenario==='speech'||scenario==='talk'){
                 const t=scenario==='speech'?.012:.32;
                 tone(470,t,.23);tone(940,t+.26,.24);tone(1410,t+.53,.29);
              }
            }""",scenario)
        else: page.evaluate('window.faces=true')
        if scenario=='cancel':
            page.wait_for_function("plays.length===1")
            page.locator('.nubo-phone-button').click()
            page.wait_for_timeout(700)
            assert page.evaluate("!opened && plays.length===1 && mic.readyState==='ended'")
            assert page.evaluate("!callSpeaker.srcObject && welcomeTrack.readyState==='ended'")
            print("PASS cancelled before connection, mic stopped")
        else:
            page.wait_for_function("opened===1",timeout=15000)
            if scenario in ('handoff','interrupt','reject','stall','early-remote'):
                if scenario in ('reject','stall'):
                    assert page.evaluate("!localPeak && !plays.length && !callSpeaker.textContent && welcomeTrack.readyState==='ended'")
                    assert 'Hello' not in page.locator('.nubo-kiosk-response').inner_text()
                else:
                    page.wait_for_function("localPeak>.02 && welcomeStarted && callSpeaker.currentTime>.25",timeout=2500)
                    assert page.evaluate("playerHistory.join()==='local' && welcomeTrack.readyState==='live'")
                    assert 'Hello' in page.locator('.nubo-kiosk-response').inner_text()
                    assert not peer.evaluate('seq.length')
                    if scenario=='interrupt':
                        page.evaluate("tone(940,0,.4)")
                        peer.wait_for_function("seq.includes(940)",timeout=3000)
                    if scenario=='early-remote':
                        peer.evaluate("other.getSenders()[0].track.enabled=true")
                page.wait_for_function("shared && playerHistory.join()==='local,remote' && welcomeTrack.readyState==='ended'",timeout=6500)
                assert page.evaluate("localPeak>.02")== (scenario not in ('reject','stall'))
                if scenario=='handoff':
                    assert page.evaluate("performance.now()-welcomeStarted>4400")
                peer.evaluate("other.getSenders()[0].track.enabled=true")
                page.wait_for_function("remotePeak>.02",timeout=3000)
                assert page.evaluate("playerHistory.length===2")
                print("PLAYER", scenario,page.evaluate("[localPeak,remotePeak,shared]"))
            if scenario in ('speech','talk'):
                peer.wait_for_timeout(1700)
                print("RECV",offers,peer.evaluate("async()=>[seq,other.connectionState,rctx.state,...[...(await other.getStats()).values()].filter(x=>x.type==='inbound-rtp').map(x=>[x.totalSamplesDuration,x.totalAudioEnergy])]"))
                assert peer.evaluate("seq")==[470,940,1410],peer.evaluate("seq")
            timing=page.locator('[data-nubo-timing]').inner_text()
            plays=page.evaluate("plays")
            mode="guest" if scenario=='speech' else "cloud" if scenario in ['missing','unsupported','reject','stall'] else "local"
            assert offers==[mode],(room,scenario,offers,plays,timing,errors)
            assert json.loads((root/'mode').read_text())==([None,True] if mode=="cloud" else ["speech",False])
            if mode=="local":
                assert len(plays)==1 and (plays[0]['duration']<1 if room else plays[0]['duration']>4)
                assert "本機問候 " in timing,timing
                measured=int(timing.split("本機問候 ")[1].split()[0])
                if scenario!="bench": assert 0<measured<500,timing
            else: assert not plays,plays
            print("PASS",room or "desk",scenario,offers[0],timing,peer.evaluate("seq"))
            page.locator('.nubo-phone-button').click()
            page.wait_for_function("closes===1")
        assert not errors,errors
        peer.close();page.close()
        if scenario=="bench": return measured
    if os.getenv("INSTANT_BENCH"):
        room = None if os.environ["INSTANT_BENCH"]=="desk" else "201"
        times=[sample(room,"bench") for _ in range(20)]
        print("BENCH",room,statistics.median(times),sorted(times)[17],max(times))
        assert min(times)>0 and sorted(times)[17]<=500
        return
    for case in ('handoff','interrupt','reject','stall','early-remote'):
        sample(None,case)
    for room,scenario in [('201','slow'),(None,'slow'),('202','speech'),('201','talk'),('202','missing'),(None,'unsupported'),(None,'cancel')]:
        sample(room,scenario)
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/'nubo-room-profiles.json').write_text(json.dumps({'rooms':[ROOM_PROFILE,{**ROOM_PROFILE,'roomNumber':'202'}]}))
        (root/'mock.cjs').write_text(PROVIDER)
        env={**os.environ,'NUBO_PUBLIC_URL':BASE,'NUBO_DATA_DIR':tmp,'NUBO_ADMIN_SESSION_SECRET':SECRET,
             'OPENAI_API_KEY':'local-only','NUBO_ADMIN_GOOGLE_EMAIL':EMAIL,'GOOGLE_CLIENT_ID':'offline','GOOGLE_CLIENT_SECRET':'offline'}
        server=subprocess.Popen(['node','-r',str(root/'mock.cjs'),'node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',str(PORT)],env=env)
        try:
            for _ in range(160):
                with socket.socket() as sock:
                    if not sock.connect_ex(('127.0.0.1',PORT)):break
                time.sleep(.05)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=[
                    '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
                    '--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns',
                    '--autoplay-policy=no-user-gesture-required'])
                try:run(b,root)
                finally:b.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
