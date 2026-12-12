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
