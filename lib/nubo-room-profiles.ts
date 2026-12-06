import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "@/lib/json-store";

const FILE = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-room-profiles.json");
const roomNumber = z.string().trim().min(1).max(20).regex(/^[0-9A-Za-z_-]+$/);

export const roomProfileSchema = z.object({
  roomNumber,
  assistantName: z.string().trim().min(1).max(60),
  enabled: z.boolean(),
  musicEnabled: z.boolean(),
  weatherEnabled: z.boolean(),
  lightEnabled: z.boolean(),
  weatherLocation: z.string().trim().min(2).max(80),
  lightProvider: z.enum(["auto", "custom-url", "home-assistant", "tapo-cloud", "ifttt"]),
  lightRoom: z.string().trim().max(80),
  lightDevice: z.string().trim().max(120),
}).strict().refine(profile => !profile.lightEnabled || Boolean(profile.lightRoom && profile.lightDevice), {
  message: "啟用燈光時必須指定房間與裝置",
});

export type NuboRoomProfile = z.infer<typeof roomProfileSchema> & {
  revision: number;
  updatedAt: string;
};

const savedRoomSchema = z.object({
  roomNumber, assistantName: z.string().trim().min(1).max(60), enabled: z.boolean(),
  musicEnabled: z.boolean(), weatherEnabled: z.boolean(), lightEnabled: z.boolean(),
  weatherLocation: z.string().trim().min(2).max(80),
  lightProvider: z.enum(["auto", "custom-url", "home-assistant", "tapo-cloud", "ifttt"]),
  lightRoom: z.string().trim().max(80), lightDevice: z.string().trim().max(120),
  revision: z.number().int().positive(),
  updatedAt: z.string(),
}).strict().refine(profile => !profile.lightEnabled || Boolean(profile.lightRoom && profile.lightDevice));
const savedSchema = z.object({ rooms: z.array(savedRoomSchema).max(300) }).strict();

export async function readRoomProfiles(): Promise<NuboRoomProfile[]> {
  const parsed = savedSchema.safeParse(await readJson<unknown>(FILE, { rooms: [] }));
  return parsed.success ? parsed.data.rooms.sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, "zh-Hant", { numeric: true })) : [];
}

export async function readRoomProfile(room: string) {
  return (await readRoomProfiles()).find(item => item.roomNumber === room.trim()) ?? null;
}

export async function saveRoomProfile(input: unknown): Promise<NuboRoomProfile> {
  const profile = roomProfileSchema.parse(input);
  const rooms = await readRoomProfiles();
  const previous = rooms.find(item => item.roomNumber === profile.roomNumber);
  const next: NuboRoomProfile = {
    ...profile,
    revision: Math.max((previous?.revision ?? 0) + 1, Date.now()),
    updatedAt: new Date().toISOString(),
  };
  await writeJson(FILE, { rooms: [...rooms.filter(item => item.roomNumber !== profile.roomNumber), next] });
  return next;
}
