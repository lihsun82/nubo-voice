// Executes only in the opaque, script-only frame. The private V5 engine supplies
// loadRenderer, frame, blend, trajectory, score, talkingPose and gesture.
export const deskRenderer = String.raw`
(() => {
  const renderer = loadRenderer().catch(() => null);
  function bind(event) {
    if (event.source !== parent || event.data !== "desk-v5-bind" || !event.ports[0]) return;
    removeEventListener("message", bind);
    const port = event.ports[0];
    let failed = false, current = null, prior = null, mode = "", since = 0;
    let plan = null, planId = -1, last = 0, updateAt = 0, state = {mode:"listen",level:0};
    const fail = () => { if (!failed) port.postMessage("failed"); failed = true; };
    canvas.addEventListener("webglcontextlost", fail);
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
      function tick(ms) {
        if (failed) return;
        const t = ms/1000, fresh = ms - updateAt < 190;
        const level = fresh ? state.level : 0;
        const wanted = !fresh && state.mode !== "listen" ? "listen" : state.mode;
        if (ms-last < (wanted === "listen" ? 48 : 29)) return requestAnimationFrame(tick);
        last = ms;
        try {
          if (mode !== wanted) { mode = wanted; prior = current; since = t; }
          const age = t-since;
          const pose = frame(mode, age, t, level, 0);
          if (mode === "speak" && age < 3.2) pose.T = gesture(age, 10);
          if (level > 0 && plan && (mode === "smile" || mode === "speak")) {
            const pos = (state.elapsed + Math.max(0,ms-updateAt))/1000;
            if (pos <= plan.duration) talkingPose(pose,plan,pos,Math.min(1,.5+level*.8));
          }
          current = prior && age < .26 ? blend(prior,pose,ease(0,.26,age)) : pose;
          current.E[3] = level > 0 ? pose.E[3] : 0;
          current.M = pose.M.slice(); current.V = pose.V.slice();
          render(current);
          if (!canvas.dataset.ready) { canvas.dataset.ready = "1"; port.postMessage("ready"); }
        } catch { return fail(); }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }).catch(fail);
  }
  addEventListener("message",bind);
})();
`;
