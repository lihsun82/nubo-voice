// Local only. No audio input, image upload or storage.
let detector;
self.onmessage = async ({data}) => {
  try {
    if (data.kind === "init") {
      if (typeof OffscreenCanvas !== "function" || !new OffscreenCanvas(1, 1).getContext("2d")) {
        throw new Error("此瀏覽器缺少背景影像畫布");
      }
      const {createCpuFacePresenceDetector} = await import(self.location.search==="?serial" ?
        "/desk-face/vendor/cpu-faces.mjs?v=vision20" : "/desk-face/start-v1/cpu-faces.mjs");
      detector = await createCpuFacePresenceDetector();
      if (data.prepareMouth) void detector.prepareMouth();
      postMessage({kind:"ready", backend:"mediapipe-litert-wasm-presence"});
      return;
    }
    if (data.kind === "frame") {
      try {
        const faces = await detector.detect(data.bitmap, data.mouth === true, data.vision === true);
        postMessage({kind:"frame", faces, t:data.t});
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
