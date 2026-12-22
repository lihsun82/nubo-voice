// Local only. No audio input, image upload or storage.
let detector, readEyes;
self.onmessage = async ({data}) => {
  try {
    if (data.kind === "init") {
      if (typeof OffscreenCanvas !== "function" || !new OffscreenCanvas(1, 1).getContext("2d")) {
        throw new Error("此瀏覽器缺少背景影像畫布");
      }
      const {createCpuFacePresenceDetector} = await import("/desk-face/vendor/cpu-faces.mjs?v=desk-fast2");
      detector = await createCpuFacePresenceDetector();
      if (data.prepareMouth) void detector.prepareMouth();
      void import("/desk-face/engine/eye-signal.mjs?v=21").then(m=>{readEyes=m.readEyes}).catch(()=>{});
      postMessage({kind:"ready", backend:"mediapipe-litert-wasm-presence"});
      return;
    }
    if (data.kind === "frame") {
      try {
        const eyes = new WeakSet();
        const check = data.lamp && readEyes ? (face,...args)=>{
          if (readEyes(...args)) eyes.add(face);
        } : undefined;
        const faces = await detector.detect(data.bitmap, data.mouth === true, data.vision === true, undefined, check);
        postMessage({kind:"frame", faces, eyeLocks:check ? faces.map(face=>eyes.has(face)) : undefined, t:data.t});
      } finally {
        data.bitmap.close();
      }
    }
    if (data.kind === "close") {
      detector?.close();
      detector = null;
      close();
    }
  } catch (error) {
    postMessage({kind:"error", detail:String(error?.message || error).slice(0,140)});
  }
};
