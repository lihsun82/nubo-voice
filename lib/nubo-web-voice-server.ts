import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "@/lib/json-store";
import { DEFAULT_DELIVERY, LIVE_OPTIONS, WEB_DEFAULTS, type WebVoiceSettings } from "@/lib/nubo-web-voice";

const file = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-web-voice.json");

const level = z.number().int().min(-2).max(2);
const deliverySchema = z.object({
  gentleness: level, friendliness: level, expression: level, pauses: level,
  taiwanAccent: level, energy: level, formality: level, detail: level,
}).strict();

export const webVoiceSchema = z.object({
  enabled: z.boolean(),
  voice: z.enum(Object.keys(LIVE_OPTIONS) as (keyof typeof LIVE_OPTIONS)[]),
  delivery: deliverySchema.optional(),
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
    if (parsed.success) {
      const { settings, revision } = parsed.data;
      return { settings: { ...settings, delivery: settings.delivery ?? DEFAULT_DELIVERY }, revision };
    }
  } catch { /* If unreadable, keep the previous engine usable. */ }
  return { settings: { ...WEB_DEFAULTS, enabled: false }, revision: 0 };
}

let pending: Promise<void> = Promise.resolve();
export function saveWebVoice(input: z.infer<typeof webVoiceSchema>) {
  const job = pending.then(async () => {
    const prior = await readWebVoice();
    // A management page left open before the release sends only the old fields.
    const settings: WebVoiceSettings = { ...input, delivery: input.delivery ?? prior.settings.delivery };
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
