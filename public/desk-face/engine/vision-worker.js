// Dedicated to the private Vision trial. The input frame is transferred
// back to the same tab so contours are drawn on the frame that produced them.
let detector;
self.onmessage = async ({data}) => {
  let bitmap=data.bitmap;
  try {
    if (data.kind==="init") {
      const {createCpuFacePresenceDetector}=await import("/desk-face/vendor/cpu-faces.mjs?v=vision20");
      detector=await createCpuFacePresenceDetector();
      void detector.prepareMouth();
      postMessage({kind:"ready"});
    } else if(data.kind==="frame") {
      const faces=await detector.detect(bitmap,true,true);
      postMessage({kind:"frame",t:data.t,faces,bitmap},[bitmap]);
      bitmap=null;
    }
  } catch {
    postMessage({kind:"error"});
  } finally { bitmap?.close(); }
};
