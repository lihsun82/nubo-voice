import { defaultDeskMic, isDeskMicMode, type DeskMicMode } from "./nubo-desk-speech.ts";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const marker = () => path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-desk-face-trial.enabled");

export async function readDeskFaceEnabled() {
  try { return (await fs.stat(marker())).isFile(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

// The marker is independent of the guest/voice revision. Each change is one
// atomic filesystem operation on the same persistent volume as the admin settings.
export async function setDeskFaceEnabled(enabled: boolean) {
  const file = marker();
  try {
    if (enabled) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "", { flag: "wx", mode: 0o600 });
    } else {
      await fs.unlink(file);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== (enabled ? "EEXIST" : "ENOENT")) throw error;
  }
  return readDeskFaceEnabled();
}


// Separate opt-in for automatic guest greeting. It never changes the existing
// manual face-detection trial switch or any voice configuration.
const autoWakeMarker = () => path.join(
  process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"),
  "nubo-desk-face-auto-wake.enabled",
);

export async function readDeskFaceAutoWakeEnabled() {
  try { return (await fs.stat(autoWakeMarker())).isFile(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function setDeskFaceAutoWakeEnabled(enabled: boolean) {
  const file = autoWakeMarker();
  try {
    if (enabled) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "", { flag: "wx", mode: 0o600 });
    } else {
      await fs.unlink(file);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== (enabled ? "EEXIST" : "ENOENT")) throw error;
  }
  return readDeskFaceAutoWakeEnabled();
}

const delayFile = () => path.join(path.dirname(autoWakeMarker()), "nubo-desk-absence-seconds.json");
export function validAbsenceSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 3 && value <= 15;
}
export async function readAbsenceSeconds() {
  try {
    const value = JSON.parse(await fs.readFile(delayFile(), "utf8"));
    return validAbsenceSeconds(value) ? value : 6;
  } catch { return 6; }
}
export async function saveAbsenceSeconds(seconds: number) {
  if (!validAbsenceSeconds(seconds)) throw new RangeError("Invalid absence interval");
  const file = delayFile();
  const temp = file + "." + randomUUID();
  await fs.mkdir(path.dirname(file), {recursive:true});
  try {
    await fs.writeFile(temp, JSON.stringify(seconds), {mode:0o600, flag:"wx"});
    await fs.rename(temp,file);
  } finally { await fs.rm(temp,{force:true}); }
}

const micFile = () => path.join(path.dirname(autoWakeMarker()), "nubo-desk-mic-mode.json");
export async function readDeskMicMode(): Promise<DeskMicMode> {
  try {
    const value:unknown = JSON.parse(await fs.readFile(micFile(),"utf8"));
    if (!isDeskMicMode(value)) throw new Error("Invalid desk microphone mode");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // Existing production desks opt in through the authenticated admin.
      return process.env.RAILWAY_ENVIRONMENT_NAME === "testing" ? "smart" : defaultDeskMic;
    }
    throw error;
  }
}
export async function saveDeskMicMode(mode:DeskMicMode) {
  if (!isDeskMicMode(mode)) throw new RangeError("Invalid desk microphone mode");
  const file=micFile(),tmp=file+"."+randomUUID();
  await fs.mkdir(path.dirname(file),{recursive:true});
  try {
    await fs.writeFile(tmp,JSON.stringify(mode),{mode:0o600,flag:"wx"});
    await fs.rename(tmp,file);
  } finally { await fs.rm(tmp,{force:true}); }
}

import { isVisionSettings, type VisionSettings } from "./nubo-vision-settings.ts";
const visionFile=()=>path.join(path.dirname(autoWakeMarker()),"nubo-desk-vision-v2.json");
export async function readVisionSettings():Promise<VisionSettings>{
  try {
    const v:unknown=JSON.parse(await fs.readFile(visionFile(),"utf8"));
    if(isVisionSettings(v))return v;
    throw new Error("Invalid desk vision setting");
  } catch(error) {
    if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
    // This rollout is limited to the approved Jinxin service. This switch
    // cannot turn on the camera, auto-wake, or pair or enroll a device.
    const enabled=process.env.RAILWAY_ENVIRONMENT_ID==="31a8d07a-c5fb-466f-b3f9-fa9adeb90adb" &&
      process.env.RAILWAY_SERVICE_ID==="9e5ce390-6b81-4d14-a90c-7cdcc7438939";
    return {enabled,sensitivity:"normal",suppress:true};
  }
}
export async function saveVisionSettings(v:VisionSettings) {
  if(!isVisionSettings(v))throw new RangeError("Invalid desk vision setting");
  const file=visionFile(),tmp=file+"."+randomUUID();
  await fs.mkdir(path.dirname(file),{recursive:true});
  try {
    await fs.writeFile(tmp,JSON.stringify(v),{mode:0o600,flag:"wx"});
    await fs.rename(tmp,file);
  } finally {await fs.rm(tmp,{force:true});}
}
