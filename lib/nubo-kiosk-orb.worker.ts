import { createKioskOrbRenderer } from "./nubo-kiosk-orb-renderer";
import type { NuboVoicePhase } from "./nubo-voice-phase";

type OrbFrame = { pixels: number; size: number; phase: NuboVoicePhase; level: number; delta: number; still: boolean };

const surface = new OffscreenCanvas(1, 1);
const context = surface.getContext("2d");
if (!context) throw new Error("Offscreen canvas unavailable");
const draw = createKioskOrbRenderer(context);

self.onmessage = ({ data }: MessageEvent<OrbFrame>) => {
  const { pixels, size, phase, level, delta, still } = data;
  if (surface.width !== pixels || surface.height !== pixels) {
    surface.width = surface.height = pixels;
  }
  context.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
  draw(size, phase, level, delta, still);
  const frame = surface.transferToImageBitmap();
  self.postMessage(frame, { transfer: [frame] });
};
