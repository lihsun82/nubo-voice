// Passive accounting. Never retain the wire event, audio, transcript, tool payload or credentials.
// Costs are estimates from reported model usage only. Excludes external tools and transcription.
type Engine = "realtime" | "live";
type End = "stop" | "closed" | "error" | "pagehide" | "superseded";
type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => v && typeof v === "object" ? v as Fields : {};
const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 1e9 ? v : null;

export function emptyMetrics() {
  return {
    elapsedMs: 0, responses: 0, missingUsage: 0, duplicates: 0, unfinished: 0,
    input: 0, cached: 0, output: 0, inputAudio: 0, outputAudio: 0,
    firstInput: 0, peakInput: 0, peakUncached: 0, lastInput: 0, toolCalls: 0,
    transcriptions: 0, transcriptionInput: 0, transcriptionOutput: 0, transcriptionUnknown: 0,
    unknownPrice: 0, observedTokenMicroUsd: 0,
    liveSeconds: 0, liveActive: 0, livePaused: 0, liveReported: 0, liveSplit: 0, liveFinal: 0,
  };
}
type Metrics = ReturnType<typeof emptyMetrics>;
export type CallSummary = { engine: Engine; end: End; metrics: Metrics };

export function estimate(s: CallSummary) {
  const m = s.metrics;
  const tokenUsd = m.responses > m.unknownPrice ? m.observedTokenMicroUsd / 1e6 : null;
  const liveUsd = m.liveReported ? Number(((m.liveActive * .05 + m.livePaused * .02) / 60).toFixed(8)) : null;
  const observedUsd = tokenUsd === null && liveUsd === null ? null :
    Number(((tokenUsd ?? 0) + (liveUsd ?? 0)).toFixed(8));
  return { tokenUsd, liveUsd, observedUsd, assumedActive: !!m.liveReported && !m.liveSplit,
    partial: !!(m.missingUsage || m.unknownPrice || m.unfinished || s.end === "error" ||
      s.end === "pagehide" || s.end === "superseded" ||
      (s.engine === "live" ? !m.liveFinal : !m.responses)) };
}

// Standard USD per million tokens. No guessing if a model or a modality is unknown.
function price(model: unknown, input: number, cached: number, output: number, u: Fields) {
  if (typeof model !== "string") return null;
  const name = model.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  if (name === "gpt-5.4-mini") return (input - cached) * .75 + cached * .075 + output * 4.5;
  const mini = name === "gpt-realtime-2.1-mini";
  if (!mini && name !== "gpt-realtime-2.1") return null;
  const i = fields(u.input_token_details), o = fields(u.output_token_details);
  const c = fields(i.cached_tokens_details);
  const ia = count(i.audio_tokens), it = count(i.text_tokens), oa = count(o.audio_tokens);
  const ca = cached === 0 || ia === 0 ? 0 : count(c.audio_tokens);
  if (ia === null || it === null || oa === null || ca === null ||
      ia + it !== input || oa > output || ca > ia || ca > cached || cached - ca > it) return null;
  return (it - cached + ca) * (mini ? .60 : 4) + (cached - ca) * (mini ? .06 : .40)
    + (ia - ca) * (mini ? 10 : 32) + ca * (mini ? .30 : .40)
    + (output - oa) * (mini ? 2.4 : 24) + oa * (mini ? 20 : 64);
}

export function callMeter(engine: Engine, report: (s: CallSummary) => void) {
  const m = emptyMetrics();
  const seen = new Set<string>(), pending = new Set<string>();
  let started: number | undefined;
  let ended = false, microUsd = 0;
  let model: unknown;
  const mark = () => { started ??= Date.now(); };
  function unique(prefix: string, id: unknown) {
    if (typeof id !== "string" || !id) { m.missingUsage++; return false; }
    const key = prefix + id;
    if (seen.has(key)) { m.duplicates++; return false; }
    seen.add(key);
    return true;
  }
  function record(raw: unknown) {
    const outer = fields(raw);
    if (outer.type === "session.created" || outer.type === "session.started") mark();
    if (engine === "realtime" && (outer.type === "session.created" || outer.type === "session.updated")) {
      model = fields(outer.session).model ?? model;
    }
    if (engine === "live" && (outer.type === "session.usage.updated" || outer.type === "session.closed")) {
      const u = fields(outer.usage), seconds = count(u.seconds);
      if (seconds === null || m.liveFinal || seconds < m.liveSeconds) return;
      mark();
      const a = count(u.active_seconds), p = count(u.paused_seconds);
      const split = a !== null && p !== null && a + p === seconds;
      if (split || seconds !== m.liveSeconds || !m.liveReported) {
        m.liveSplit = Number(split);
        m.liveActive = split ? a : seconds;
        m.livePaused = split ? p : 0;
      }
      m.liveSeconds = seconds;
      m.liveReported = 1;
      m.liveFinal = Number(outer.type === "session.closed");
      return;
    }
    if (engine === "realtime" && outer.type === "conversation.item.input_audio_transcription.completed") {
      if (!unique("t:", outer.item_id ?? outer.event_id)) return;
      m.transcriptions++;
      const u = fields(outer.usage);
      const i = count(u.input_tokens), o = count(u.output_tokens);
      if (i === null || o === null) { m.transcriptionUnknown++; return; }
      m.transcriptionInput += i;
      m.transcriptionOutput += o;
      return;
    }
    const event = engine === "live" ? fields(outer.type === "response.event" ? outer.event : null) : outer;
    const r = fields(event.response);
    if (event.type === "response.created" && typeof r.id === "string" && !seen.has("r:" + r.id)) {
      pending.add(r.id);
    }
    if (engine === "live" ? !["response.completed","response.failed","response.incomplete","response.cancelled"].includes(String(event.type))
        : event.type !== "response.done") return;
    mark();
    if (!unique("r:", r.id)) return;
    pending.delete(String(r.id));
    if (Array.isArray(r.output)) m.toolCalls += r.output.filter(x => fields(x).type === "function_call").length;
    const u = fields(r.usage);
    const i = count(u.input_tokens), o = count(u.output_tokens);
    const detail = fields(u.input_token_details ?? u.input_tokens_details);
    const cached = count(detail.cached_tokens);
    if (i === null || o === null || (cached !== null && cached > i)) { m.missingUsage++; return; }
    if (!m.responses) m.firstInput = i;
    m.responses++;
    m.lastInput = i;
    m.peakInput = Math.max(m.peakInput, i);
    if (cached !== null) m.peakUncached = Math.max(m.peakUncached, i - cached);
    m.input += i;
    m.cached += cached ?? 0;
    m.output += o;
    m.inputAudio += count(detail.audio_tokens) ?? 0;
    m.outputAudio += count(fields(u.output_token_details).audio_tokens) ?? 0;
    const amount = cached === null ? null : price(r.model ?? model, i, cached, o, u);
    if (amount === null) m.unknownPrice++;
    else microUsd += amount;
  }
  function finish(end: End) {
    if (ended) return;
    ended = true;
    try {
      if (typeof window !== "undefined") window.removeEventListener("pagehide", hide);
      if (started === undefined && !pending.size && !m.missingUsage && !m.transcriptions) return;
      m.elapsedMs = Math.max(0, Date.now() - (started ?? Date.now()));
      m.unfinished = pending.size;
      m.observedTokenMicroUsd = Math.round(microUsd);
      report({ engine, end, metrics: { ...m } });
    } catch { /* Accounting failure must not change call teardown. */ }
    finally { seen.clear(); pending.clear(); }
  }
  const hide = () => finish("pagehide");
  if (typeof window !== "undefined") window.addEventListener("pagehide", hide, { once: true });
  return {
    finish,
    observe(raw: unknown) {
      if (!ended) try { record(raw); } catch { m.missingUsage++; }
    },
  };
}
