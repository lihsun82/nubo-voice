import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "./nubo-admin-auth";
import { targetCount, type HomeItem, type HomeJob, type RemoteView } from "./home-remote";

const cookie = "nubo_x1_control";
const file = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-home-relay.json");
const lifetime = 180 * 86400;
const hex = () => randomBytes(16).toString("hex");
const hash = (s: string) => createHash("sha256").update(s).digest();
const name = z.string().max(120);
const target = z.object({ structure: name, room: name, device: name }).strict();
const inventory = z.array(target.extend({ on: z.boolean(), off: z.boolean() }).strict()).max(512);
type Registration = { id: string; owner: string; digest: string; until: number };
type Result = { ok: boolean; message: string };
type State = {
  registration: Registration; devices: HomeItem[]; version: string; failed: boolean;
  listener?: (job?: HomeJob) => void;
  ready?: () => void;
  pending?: { job: HomeJob; issued: number; claimed: boolean; finish: (result: Result) => void };
};
let state: State | null | undefined;

function fresh(registration: Registration): State {
  return { registration, devices: [], version: hex(), failed: false };
}

function current() {
  if (state === undefined) {
    try {
      const reg = JSON.parse(readFileSync(file, "utf8")) as Registration;
      state = reg && reg.until > Date.now() ? fresh(reg) : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      state = null;
    }
  }
  if (state && state.registration.until <= Date.now()) clearRelay(state);
  return state;
}

function clearRelay(s: State) {
  rmSync(file, { force: true });
  state = null;
  s.listener?.();
  s.ready?.();
  s.pending?.finish({ ok: false, message: "連線已解除，請確認裝置狀態。" });
}

const reply = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const error = (message: string, status: number) => reply({ error: message }, status);

export function remoteView(owner: string): RemoteView | undefined {
  const s = current();
  if (!s || s.registration.owner !== owner) return;
  return { id: s.registration.id, online: !!s.listener || !!s.pending, busy: !!s.pending,
    devices: s.devices, version: s.version, failed: s.failed };
}

// Called only after a successful, short-lived X1 code exchange and local opt-in.
// Store a hash, never Google credentials or a persistent inventory.
export function enableRelay(owner: string) {
  if (current()) return error("已有 X1 連線，請先在網頁解除舊連線。", 409);
  const key = randomBytes(32).toString("hex");
  const registration = { owner, id: hex(), digest: hash(key).toString("hex"), until: Date.now() + lifetime * 1000 };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(registration), { mode: 0o600 });
  renameSync(file + ".tmp", file);
  state = fresh(registration);
  const response = reply({ enabled: true });
  response.cookies.set(cookie, key, { httpOnly: true, sameSite: "strict", secure: true,
    path: "/api/admin/google-home-code", maxAge: lifetime });
  return response;
}

function listen(s: State, signal: AbortSignal) {
  // Only dispatch to a live, waiting tablet. Never queue for reconnection.
  s.listener?.();
  return new Promise<NextResponse>(resolve => {
    const cancel = () => finish();
    const timer = setTimeout(cancel, 15_000);
    function finish(job?: HomeJob) {
      if (s.listener !== finish) return;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      s.listener = undefined;
      resolve(reply({ job: job ?? null }));
    }
    s.listener = finish;
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    else s.ready?.();
  });
}

export async function relayPost(req: NextRequest, value: unknown) {
  const parsed = z.discriminatedUnion("action", [
    z.object({ action: z.literal("remote"), id: name, version: name,
      op: z.enum(["on","off","scan"]), target: target.optional() }).strict(),
    z.object({ action: z.literal("revoke"), id: name }).strict(),
    z.object({ action: z.literal("claim"), job: name }).strict(),
    z.object({ action: z.literal("listen") }).strict(),
    z.object({ action: z.literal("report"), devices: inventory.nullable(), job: name.optional(),
      success: z.boolean().optional(), count: z.number().int().nonnegative().max(512).optional() }).strict(),
  ]).safeParse(value);
  if (!parsed.success) return error("控制格式無效。", 400);
  const body = parsed.data;
  if (body.action === "remote" || body.action === "revoke") {
    const admin = await getAdminSession(req);
    if (!admin) return error("請登入管理後台。", 401);
    const s = current();
    if (!s || s.registration.owner !== admin.sub || body.id !== s.registration.id)
      return error("X1 連線已變更，請重新整理。", 409);
    if (body.action === "revoke") {
      clearRelay(s);
      return reply({ revoked: true });
    }
    if (s.pending || !s.listener) return error("X1 忙碌或離線，未送出指令。", 409);
    if (body.version !== s.version) return error("清單已更新，請重新選擇。", 409);
    const count = body.op === "scan" ? 0 : body.target && targetCount(s.devices, body.target, body.op);
    if (body.op !== "scan" && !count) return error("裝置不存在、名稱重複或不支援此操作。", 400);
    const job: HomeJob = { id: hex(), action: body.op, target: body.target, count: count || 0 };
    return new Promise<NextResponse>(resolve => {
      const timer = setTimeout(() => finish({ ok: false, message: "未收到 X1 回報，請確認現場狀態。指令不會重送。" }), 35_000);
      function finish(result: Result) {
        clearTimeout(timer);
        s!.pending = undefined;
        // The tablet posts its result just before reopening the listener.
        // Let it reconnect before the browser refreshes its control buttons.
        if (state !== s || s!.listener) {
          resolve(reply(result));
          return;
        }
        const fallback = setTimeout(done, 1200);
        function done() {
          clearTimeout(fallback);
          s!.ready = undefined;
          resolve(reply(result));
        }
        s!.ready = done;
      }
      s.pending = { job, finish, issued: Date.now(), claimed: false };
      s.listener!(job);
    });
  }
  const s = current();
  const key = req.cookies.get(cookie)?.value;
  if (!s || !key || !timingSafeEqual(hash(key), Buffer.from(s.registration.digest, "hex")))
    return error("X1 連線已失效。", 401);
  if (body.action === "listen") return listen(s, req.signal);
  if (body.action === "claim") {
    if (!s.pending || s.pending.job.id !== body.job || s.pending.claimed || Date.now() - s.pending.issued > 12_000)
      return error("指令已失效。", 409);
    s.pending.claimed = true;
    return reply({ allowed: true });
  }
  if (body.job && body.job !== s.pending?.job.id) return error("指令已失效。", 409);
  s.devices = body.devices ?? [];
  s.failed = body.devices === null;
  s.version = hex();
  if (body.job && s.pending) {
    const { job, finish } = s.pending;
    const ok = (job.action === "scan" || s.pending.claimed) && !!body.devices && !!body.success && body.count === job.count;
    finish({ ok, message: ok ? job.action === "scan" ? "裝置清單已更新。" :
      "X1 已回報" + (job.action === "on" ? "開啟" : "關閉") + "成功，共 " + body.count + " 個裝置。" :
      "未能確認全部完成，請檢查裝置與授權後重新掃描。" });
  }
  return reply({ received: true });
}
