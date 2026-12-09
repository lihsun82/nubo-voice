// LiteRT loads its single-threaded WASM runtime inside a classic worker.
let detector;
self.onmessage = async ({data}) => {
  try {
    if (data.kind === "init") {
      if (typeof OffscreenCanvas !== "function" || !new OffscreenCanvas(1, 1).getContext("2d")) {
        throw new Error("此瀏覽器缺少背景影像畫布");
      }
      const {createCpuFaceDetector} = await import("/desk-face/vendor/cpu-faces.mjs");
      detector = await createCpuFaceDetector();
      postMessage({kind: "ready", backend: "mediapipe-litert-wasm"});
      return;
    }
    if (data.kind === "frame") {
      try {
        const faces = await detector.detect(data.bitmap);
        postMessage({kind: "frame", faces, t: data.t});
      } finally {
        data.bitmap.close();
      }
    }
  } catch (error) {
    postMessage({kind: "error", detail: String(error?.message || error).slice(0, 140)});
  }
};
