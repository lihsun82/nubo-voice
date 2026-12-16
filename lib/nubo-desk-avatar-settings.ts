import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { deskAvatarDefaults, isDeskAvatarSettings, type DeskAvatarSettings } from "./nubo-desk-avatar.ts";

const filename = () => path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(),"data"),"nubo-desk-avatar.json");

export async function readDeskAvatarSettings(): Promise<DeskAvatarSettings> {
  try {
    const data: unknown = JSON.parse(await fs.readFile(filename(),"utf8"));
    if (!isDeskAvatarSettings(data)) throw Error("Invalid desk avatar settings");
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {...deskAvatarDefaults};
    throw error;
  }
}

export async function saveDeskAvatarSettings(settings: DeskAvatarSettings) {
  if (!isDeskAvatarSettings(settings)) throw Error("Invalid desk avatar settings");
  const file = filename(), temp = file + "." + randomUUID();
  await fs.mkdir(path.dirname(file), {recursive:true});
  try {
    await fs.writeFile(temp, JSON.stringify(settings), {flag:"wx", mode:0o600});
    await fs.rename(temp,file);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

// Resolve the surface from the signed session, never a query string or a native flag.
export async function readDisplaySettings(inRoom: boolean): Promise<DeskAvatarSettings> {
  const {display,roomDisplay,...motion} = await readDeskAvatarSettings().catch(() => deskAvatarDefaults);
  return {...motion,display:(inRoom ? roomDisplay : display) ?? "v5"};
}
