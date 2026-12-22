import { loadLiteRt, loadAndCompile, Tensor } from "./runtime.mjs";

const base = new URL("./", import.meta.url);
const anchors = [];
for (const [grid, boxes] of [[16, 2], [8, 6]]) {
  for (let row = 0; row < grid; row++) {
    for (let column = 0; column < grid; column++) {
      for (let n = 0; n < boxes; n++) {
        anchors.push([(column + 0.5) / grid, (row + 0.5) / grid]);
      }
    }
  }
}

function prepareTensor(image, roi, size, offset, divisor) {
  const { data, width, height } = image;
  const result = new Float32Array(size * size * 3);
  const cos = Math.cos(roi.angle), sin = Math.sin(roi.angle);
  const step = roi.side / size;
  let index = 0;
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5 - size / 2) * step;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - size / 2) * step;
      const sx = roi.x + cos * dx - sin * dy - 0.5;
      const sy = roi.y + sin * dx + cos * dy - 0.5;
      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
        for (let channel = 0; channel < 3; channel++) result[index++] = -offset / divisor;
        continue;
      }
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
      const fx = sx - x0, fy = sy - y0;
      const a = 4 * (y0 * width + x0), b = 4 * (y0 * width + x1);
      const c = 4 * (y1 * width + x0), d = 4 * (y1 * width + x1);
      for (let k = 0; k < 3; k++) {
        const top = data[a + k] * (1 - fx) + data[b + k] * fx;
        const bottom = data[c + k] * (1 - fx) + data[d + k] * fx;
        result[index++] = ((top * (1 - fy) + bottom * fy) - offset) / divisor;
      }
    }
  }
  return result;
}

async function run(model, values, size) {
  const input = new Tensor(values, [1, size, size, 3]);
  let outputs = [];
  try {
    outputs = await model.run(input);
    return outputs.map(output => output.toTypedArray().slice());
  } finally {
    for (const output of outputs) output.delete();
    input.delete();
  }
}

function intersectionOverUnion(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w/2, b.x + b.w/2) - Math.max(a.x - a.w/2, b.x - b.w/2));
  const h = Math.max(0, Math.min(a.y + a.h/2, b.y + b.h/2) - Math.max(a.y - a.h/2, b.y - b.h/2));
  const overlap = w * h;
  return overlap / Math.max(1e-7, a.w * a.h + b.w * b.h - overlap);
}

function regions(boxes, scores, width, height) {
  const side = Math.max(width, height), ox = (width - side)/2, oy = (height - side)/2;
  const candidates = [];
  for (let i = 0; i < scores.length; i++) {
    const score = 1 / (1 + Math.exp(-scores[i]));
    if (score < 0.60) continue;
    const [ax, ay] = anchors[i], k = i * 16;
    const scale = side / 128;
    const x = ox + side * ax + boxes[k] * scale;
    const y = oy + side * ay + boxes[k + 1] * scale;
    const w = boxes[k + 2] * scale, h = boxes[k + 3] * scale;
    if (w < 2 || h < 2) continue;
    const ex = boxes[k + 6] - boxes[k + 4];
    const ey = boxes[k + 7] - boxes[k + 5];
    candidates.push({score, x, y, w, h, ex, ey});
  }
  candidates.sort((a, b) => b.score - a.score);
  const selected = [];
  while (candidates.length && selected.length < 2) {
    const best = candidates.shift();
    const overlaps = [best];
    for (let i = candidates.length - 1; i >= 0; i--) {
      if (intersectionOverUnion(best, candidates[i]) > 0.3) overlaps.push(...candidates.splice(i, 1));
    }
    const total = overlaps.reduce((sum, item) => sum + item.score, 0);
    const mean = key => overlaps.reduce((sum, item) => sum + item[key] * item.score, 0) / total;
    selected.push({x:mean("x"), y:mean("y"), side:1.5 * Math.max(mean("w"),mean("h")), angle:Math.atan2(mean("ey"),mean("ex"))});
  }
  return selected;
}

function summarize(points, roi, width, height) {
  const cos = Math.cos(roi.angle), sin = Math.sin(roi.angle);
  let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
  for (let i=0; i<points.length; i+=3) {
    const dx=(points[i]/256-0.5)*roi.side, dy=(points[i+1]/256-0.5)*roi.side;
    const x=(roi.x+cos*dx-sin*dy)/width, y=(roi.y+sin*dx+cos*dy)/height;
    minX=Math.min(minX,x); minY=Math.min(minY,y);
    maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
  }
  const distance=(a,b)=>Math.hypot(points[3*a]-points[3*b],points[3*a+1]-points[3*b+1]);
  const mouthWidth=distance(61,291);
  if (!(mouthWidth>1 && maxX>minX && maxY>minY)) return null;
  return {x:minX,y:minY,width:maxX-minX,height:maxY-minY,cx:(maxX+minX)/2,cy:(maxY+minY)/2,gap:distance(13,14)/mouthWidth};
}

// Two closed 20-point rings in the MediaPipe face landmark topology.
// Output is opt-in for local workers, never part of a call payload.
const rim = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
const inside = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
function lipGeometry(points,roi,width,height) {
  const cos=Math.cos(roi.angle),sin=Math.sin(roi.angle);
  const mouth=[];
  for (const i of [...rim,...inside]) {
    const dx=(points[i*3]/256-.5)*roi.side, dy=(points[i*3+1]/256-.5)*roi.side;
    const x=(roi.x+cos*dx-sin*dy)/width, y=(roi.y+sin*dx+cos*dy)/height;
    if (!(x>=0 && x<=1 && y>=0 && y<=1)) return;
    mouth.push([x,y]);
  }
  const dist=(a,b)=>Math.hypot((mouth[a][0]-mouth[b][0])*width,(mouth[a][1]-mouth[b][1])*height);
  const span=dist(0,10);
  if (span<6) return;
  const profile=[3,4,5,6,7].map(i=>dist(20+i,40-i)/span);
  if(profile.some(value=>value>1.25))return;
  return {mouth,profile};
}

export async function createCpuFaceDetector() {
  // The classic worker's location is independent from the WASM asset directory.
  self.Module = {locateFile: name => new URL(name, base).href};
  // Pin the single-threaded compatibility variant. This path needs no WebGL or WebGPU.
  await loadLiteRt(new URL("litert_wasm_compat_internal.js", base).href);
  const paths=["face_detector.tflite","face_landmarks_detector.tflite"];
  const bytes=await Promise.all(paths.map(async name=>{
    const response=await fetch(new URL(name,base));
    if(!response.ok) throw new Error("無法載入 CPU 嘴型模型");
    return new Uint8Array(await response.arrayBuffer());
  }));
  const detector=await loadAndCompile(bytes[0],{accelerator:"wasm"});
  let face;
  try {face=await loadAndCompile(bytes[1],{accelerator:"wasm"});}
  catch (error) {detector.delete();throw error;}
  let capture, ctx;
  async function detectPixels(image) {
    const {width,height}=image;
    const whole={x:width/2,y:height/2,angle:0,side:Math.max(width,height)};
    const [boxes,scores]=await run(detector,prepareTensor(image,whole,128,127.5,127.5),128);
    const results=[];
    for(const roi of regions(boxes,scores,width,height)) {
      const [points,presence]=await run(face,prepareTensor(image,roi,256,0,255),256);
      if (presence[0]<0.4055) continue;
      const result=summarize(points,roi,width,height);
      if(result)results.push(result);
    }
    return results;
  }
  return {
    detectPixels,
    async detect(bitmap) {
      const scale=Math.min(1,480/Math.max(bitmap.width,bitmap.height));
      const width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale));
      if(!capture || width!==capture.width || height!==capture.height) {
        capture=new OffscreenCanvas(width,height);
        ctx=capture.getContext("2d",{willReadFrequently:true});
        if(!ctx)throw new Error("此裝置無法取得背景 2D 畫布");
      }
      ctx.drawImage(bitmap,0,0,width,height);
      return detectPixels(ctx.getImageData(0,0,width,height));
    },
    close() {face.delete();detector.delete();capture=null;ctx=null;}
  };
}



// Standby confirms candidate regions with the same local landmark model
// used for guarded calls. A transient loading failure must be recoverable.
export async function createCpuFacePresenceDetector() {
  self.Module = {locateFile: name => new URL(name, base).href};
  await loadLiteRt(new URL("litert_wasm_compat_internal.js", base).href);
  const response = await fetch(new URL("face_detector.tflite", base));
  if (!response.ok) throw new Error("無法載入本機臉部偵測模型");
  const model = await loadAndCompile(new Uint8Array(await response.arrayBuffer()), {accelerator:"wasm"});
  let capture, ctx, landmarks, warming, retryAt=0;
  function prepareMouth() {
    if (performance.now()<retryAt) return;
    return warming ??= (async () => {
      const file = await fetch(new URL("face_landmarks_detector.tflite", base), {signal:AbortSignal.timeout(15000)});
      if (!file.ok) throw new Error("landmark load");
      landmarks = await loadAndCompile(new Uint8Array(await file.arrayBuffer()), {accelerator:"wasm"});
    })().catch(() => { landmarks = null; retryAt=performance.now()+15000; warming=undefined; });
  }
  return {
    prepareMouth,
    async detect(bitmap, mouth = false, contours = false, onSingleMesh = undefined, onLampEyes = undefined) {
      if (mouth) void prepareMouth();
      const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      if (!capture || width !== capture.width || height !== capture.height) {
        capture = new OffscreenCanvas(width, height);
        ctx = capture.getContext("2d", {willReadFrequently:true});
        if (!ctx) throw new Error("此瀏覽器無法建立本機影像畫布");
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      const whole = {x:width/2, y:height/2, angle:0, side:Math.max(width,height)};
      const image = ctx.getImageData(0,0,width,height);
      const [boxes, scores] = await run(model, prepareTensor(image, whole, 128, 127.5, 127.5), 128);
      const rois = regions(boxes, scores, width, height);
      const faces = rois.map(roi => {
        const faceWidth = roi.side * .66;
        const faceHeight = faceWidth * 1.25;
        return {
          cx: roi.x / width,
          cy: roi.y / height,
          width: faceWidth / width,
          height: faceHeight / height,
        };
      });
      if (mouth && landmarks) {
        for (const [index, roi] of rois.entries()) {
          try {
            const [points, presence] = await run(landmarks, prepareTensor(image,roi,256,0,255),256);
            if (presence[0] >= .4055) {
              const summary = summarize(points,roi,width,height);
              // Optional display-only fallback. Never attach eye data to speech inputs.
              if (onLampEyes && !(summary && Number.isFinite(summary.gap) && summary.gap>=0 && summary.gap<=1.25)) {
                try { onLampEyes(faces[index],points,roi,width,height); } catch { /* lamp only */ }
              }
              if (summary) {
                faces[index].gap = summary.gap;
                if (contours) Object.assign(faces[index],lipGeometry(points,roi,width,height));
                // Optional local preview only. Keep eye data out of the speech and wake inputs.
                if (contours && rois.length===1 && onSingleMesh) onSingleMesh(points,roi,width,height);
              }
            }
          } catch { /* Keep presence, withhold automatic audio for this frame. */ }
        }
      }
      return faces.filter(face => face.cx >= 0 && face.cx <= 1 && face.cy >= 0 && face.cy <= 1);
    },
    close() {
      landmarks?.delete();
      model.delete();
      capture = null;
      ctx = null;
    },
  };
}
