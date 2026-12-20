// Dedicated to the private Vision trial. The input frame is transferred
// back to the same tab so contours are drawn on the frame that produced them.
let detector, readEyes;
self.onmessage = async ({data}) => {
  let bitmap=data.bitmap;
  try {
    if (data.kind==="init") {
      const {createCpuFacePresenceDetector}=await import("/desk-face/vendor/cpu-faces.mjs?v=vision21");
      detector=await createCpuFacePresenceDetector();
      void detector.prepareMouth();
      // A missing diagnostic module must never block camera or lip tracking.
      void import("/desk-face/engine/eye-signal.mjs?v=21").then(m=>{readEyes=m.readEyes}).catch(()=>{});
      postMessage({kind:"ready"});
    } else if(data.kind==="frame") {
      let eyes;
      const sample=data.gaze && readEyes ? (...args)=>{
        try {eyes=readEyes(...args)} catch { /* withhold the overlay only */ }
      } : undefined;
      const faces=await detector.detect(bitmap,true,true,sample);
      postMessage({kind:"frame",t:data.t,faces,eyes,bitmap},[bitmap]);
      bitmap=null;
    }
  } catch {
    postMessage({kind:"error"});
  } finally { bitmap?.close(); }
};
