import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "@/lib/json-store";
import { WEB_DEFAULTS, type WebVoiceSettings } from "@/lib/nubo-web-voice";

const file = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-web-voice.json");

export const webVoiceSchema = z.object({
  enabled: z.boolean(),
  voice: z.enum(["marin", "gleam", "shimmer"]),
  speed: z.number().min(0.85).max(1.15),
  perceivedPitch: z.number().int().min(-30).max(30),
  brightness: z.number().min(-8).max(8),
  cadence: z.number().int().min(0).max(100),
}).strict();

const savedSchema = z.object({ settings: webVoiceSchema, revision: z.number().int().nonnegative() });
export async function readWebVoice() {
  const initial = { settings: WEB_DEFAULTS, revision: 0 };
  try {
    const parsed = savedSchema.safeParse(await readJson<unknown>(file, initial));
    if (parsed.success) return parsed.data;
  } catch { /* If unreadable, keep the previous engine usable. */ }
  return { settings: { ...WEB_DEFAULTS, enabled: false }, revision: 0 };
}

let pending: Promise<void> = Promise.resolve();
export function saveWebVoice(settings: WebVoiceSettings) {
  const job = pending.then(async () => {
    const prior = await readWebVoice();
    // Voice and delivery are re-read on every offer. Only engine changes
    // need an idle-page refresh. Do not race a quick redial after tuning.
    const revision = prior.settings.enabled === settings.enabled
      ? prior.revision : Math.max(prior.revision + 1, Date.now());
    const next = { settings, revision };
    await writeJson(file, next);
    return next;
  });
  pending = job.then(() => undefined, () => undefined);
  return job;
}
