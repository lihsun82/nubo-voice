import { timingSafeEqual } from "node:crypto";
import { emptyMetrics, estimate, type CallSummary } from "../../../lib/nubo-call-meter";

export const runtime = "nodejs";
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

// No browser-provided text or identifiers reach the service log. Never contact OpenAI here.
export async function POST(request: Request) {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== "testing" ||
      process.env.RAILWAY_SERVICE_NAME !== "nubo-jinxin-voice-test") return reply(404);
  const owner = Buffer.from(process.env.NUBO_OPENAI_VOICE_ACCESS_CODE?.trim() || "");
  const supplied = Buffer.from(request.headers.get("x-nubo-voice-access")?.trim() || "");
  if (owner.length < 20 || owner.length !== supplied.length || !timingSafeEqual(owner, supplied)) return reply(401);
  if (request.headers.get("content-type") !== "application/json") return reply(415);
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length < 1 || length > 4096) return reply(413);
  const body = await request.json().catch(() => null);
  if (body?.engine !== "realtime" || !["stop","closed","error","pagehide","superseded"].includes(body.end) ||
      !body.metrics || typeof body.metrics !== "object") return reply(400);
  const metrics = emptyMetrics();
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) {
    const n = body.metrics[key];
    if (!Number.isSafeInteger(n) || n < 0 || n > 1e10) return reply(400);
    metrics[key] = n;
  }
  if (metrics.cached > metrics.input || metrics.inputAudio > metrics.input ||
      metrics.outputAudio > metrics.output || metrics.unknownPrice > metrics.responses ||
      metrics.liveReported || metrics.liveSeconds || metrics.liveActive || metrics.livePaused ||
      metrics.liveFinal || metrics.liveSplit) return reply(400);
  const summary: CallSummary = { engine: "realtime", end: body.end, metrics };
  console.info(JSON.stringify({ event: "nubo.sandbox.voice.usage.v1", ...summary, ...estimate(summary) }));
  return reply(204);
}
