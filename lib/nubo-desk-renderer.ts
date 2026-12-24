// Executes only in the opaque, script-only frame. The private V5 engine supplies
// loadRenderer, frame, blend, trajectory, score, talkingPose and gesture.
export const deskRenderer = String.raw`
(() => {
  let surface=canvas;
  const renderer = loadRenderer().catch(async () => {
    if (typeof loadV5Canvas !== "function") return null;
    // Browsers cannot reuse a partially created GL canvas as a 2D one.
    surface=canvas.cloneNode(false);
    canvas.replaceWith(surface);
    return loadV5Canvas(surface);
  }).catch(() => null);
  function bind(event) {
    if (event.source !== parent || event.data !== "desk-v5-bind" || !event.ports[0]) return;
    removeEventListener("message", bind);
    const port = event.ports[0];
    let failed = false, current = null, prior = null, mode = "", since = 0, deskUntil = 0;
    let plan = null, planId = -1, last = 0, updateAt = 0, state = {mode:"listen",level:0};
    const fail = () => { if (!failed) port.postMessage("failed"); failed = true; };
    canvas.addEventListener("webglcontextlost", () => { if (surface === canvas) fail(); });
    port.onmessage = ({data}) => {
      state = data;
      updateAt = performance.now();
      if (data.id !== planId) {
        planId = data.id;
        plan = data.text && data.duration > 0 ? trajectory(score(data.text, data.duration/1000)) : null;
        if (plan && !plan.units.length) plan = null;
      }
    };
    renderer.then(render => {
      if (!render) return fail();
      const prioritizeCamera=new URLSearchParams(location.search).get("deskTrial")==="C";
      let lastTick=0, idleUntil=0;
      function tick(ms) {
        if (failed) return;
        // A slow frame must not turn a map request into a new listening turn.
        // Expire lip energy quickly, but give the pose its own watchdog. An
        // explicit change (interruption or hangup) always wins immediately.
        const t = ms/1000, lag = ms - updateAt, fresh = lag < 190;
        const level = fresh ? state.level : 0;
        // On a slow device the first visible frame can trail the parent
        // message. Measure the minimum from actual presentation as well.
        const hold = mode === "check" && state.laptopMs > 0 && performance.now() < deskUntil;
        const requested = hold ? "check" : state.mode;
        const wanted = lag < (requested === "check" ? 2200 : 800) ? requested : "listen";
        // Leave the detector a continuous sampling window on slow renders.
        // Never reduce the speaking or lookup animation rate.
        if(prioritizeCamera){
          if(lastTick && ms-lastTick>110)idleUntil=ms+780;
          lastTick=ms;
          if(wanted==="listen" && last && ms<idleUntil && ms-last<1400)return requestAnimationFrame(tick);
        }
        if (ms-last < (wanted === "listen" ? 48 : 29)) return requestAnimationFrame(tick);
        const dt = Math.min(80, Math.max(1,ms-last));
        last = ms;
        try {
          if (mode !== wanted) {
            if (mode && (mode === "check" || wanted === "check") && surface.animate) {
              surface.animate([{opacity:.58},{opacity:1}],{duration:150,easing:"ease-out"});
            }
            mode = wanted; prior = current; since = t;
            deskUntil = mode === "check" ? performance.now() + (state.laptopMs || 0) : 0;
            surface.dataset.mode = mode;
          }
          const age = t-since;
          const pose = frame(mode, age, t, level, 0);
          if (mode === "speak" && age < 3.2) pose.T = gesture(age, 10);
          const seated = mode === "check";
          const speaking = seated || mode === "smile" || mode === "speak";
          // Keep the seated gaze and typing channels independent of lip motion.
          const mouth = seated ? frame("speak",age,t,level,0) : pose;
          let contact = false;
          if (level > 0 && plan && speaking) {
            const pos = (state.elapsed + Math.max(0,ms-updateAt))/1000;
            if (pos <= plan.duration) {
              talkingPose(mouth,plan,pos,Math.min(1,.5+level*.8));
              contact = mouth.E[3] === 0;
            }
          }
          if (seated) {
            pose.E[3] = mouth.E[3];
            pose.M[1] = mouth.M[1];
            pose.M[3] = mouth.M[3];
            pose.V = mouth.V.slice();
          }
          if (speaking && !seated && state.gestures === false) pose.T = [1,0,0,pose.T[3]];
          const previous = current;
          current = prior && age < .26 ? blend(prior,pose,ease(0,.26,age)) : pose;
          current.M = pose.M.slice(); current.V = pose.V.slice();
          // Smooth aperture and articulation in real time. Never stretch the
          // audio clock, replay an old phoneme or soften a planned lip seal.
          const gain = (state.mouthAmount ?? 100)/100;
          const tau = (100 - (state.mouthSpeed ?? 80))*2;
          const move = tau > 0 && fresh && speaking && previous ? 1-Math.exp(-dt/(level ? tau : Math.min(tau,35))) : 1;
          const approach = (from,to) => from + (to-from)*move;
          const gap = level > 0 ? Math.min(.95,pose.E[3]*gain) : 0;
          current.E[3] = contact ? 0 : approach(previous?.E[3] ?? 0, gap);
          if (current.E[3] < .012) current.E[3] = 0;
          if (speaking) {
            current.M[3] = approach(previous?.M[3] ?? 0, Math.min(1,pose.M[3]*gain));
            current.M[1] = approach(previous?.M[1] ?? 0, pose.M[1]);
            current.M[0] = approach(previous?.M[0] ?? pose.M[0],pose.M[0]);
            current.V = pose.V.map((v,i) => approach(previous?.V[i] ?? 0,v));
          }
          render(current);
          if (!surface.dataset.ready) {
            surface.dataset.ready = "1";
            surface.dataset.renderer = surface === canvas ? "webgl" : "canvas";
            port.postMessage(surface === canvas ? "ready" : "canvas-ready");
          }
        } catch { return fail(); }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }).catch(fail);
  }
  addEventListener("message",bind);
})();
`;
