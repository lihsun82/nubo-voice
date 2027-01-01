import { getLineBridgeCredentials } from "@/lib/nubo-line-credential-bridge";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const issuer = "https://token.actions.githubusercontent.com";
// Pin the repository ID, owner ID and full workflow_ref. Public source does
// not need the private project name, destination title or the dashboard URL.
const workflowDigest = "031014d996f44495abd7949d82a08a690221469f3ebf6652a29058a62f61f1ba";
const botDigest = "b863f0a78be032654ff9ef4b6f661615dda7361b46acb058dbad1616e12a4739";
const groupDigest = "6a9db0e3188c8abe96b4cbe43be3e3bef25c59d67b8522c2fcd04b504d0e80c0";
const relayDigest = "7f22f4f4a5c345adf671281e350fa4611486f06e20a4757e750805349c8c77bc";
const actorDigest = "1194167adfb678acadf536823705de9388fad1ae7086d8e1750a71bb9e13ce79";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
type SigningKey = { kid: string; kty: string; n: string; e: string; use?: string; alg?: string };
let cache: { expires: number; keys: Promise<SigningKey[]> } | undefined;

async function signingKeys(): Promise<SigningKey[]> {
  if (cache && cache.expires > Date.now()) return cache.keys;
  const keys = (async () => {
    const r = await fetch(issuer + "/.well-known/jwks", {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error("issuer");
    const data = await r.json();
    if (!Array.isArray(data.keys)) throw new Error("keys");
    return data.keys as SigningKey[];
  })();
  cache = { expires: Date.now() + 300_000, keys };
  try { return await keys; }
  catch { cache = undefined; throw new Error("issuer"); }
}

async function authorized(req: Request, audience: string, revision: string): Promise<boolean> {
  const auth = req.headers.get("authorization") || "";
  if (auth.length > 12000 || !auth.startsWith("Bearer ")) return false;
  const parts = auth.slice(7).split(".");
  if (parts.length !== 3 || !parts.every(x => /^[A-Za-z0-9_-]+$/.test(x))) return false;
  const [h, p, sig] = parts;
  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
  const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || header.crit ||
      claims.iss !== issuer || claims.aud !== audience ||
      claims.event_name !== "push" || claims.sha !== revision || claims.ref_type !== "branch" ||
      digest(String(claims.actor_id)) !== actorDigest || claims.workflow_sha !== revision ||
      String(claims.run_attempt) !== "1" || claims.repository_visibility !== "private" ||
      digest([claims.repository_id, claims.repository_owner_id, claims.workflow_ref].join(":")) !== workflowDigest ||
      ![claims.exp, claims.iat, claims.nbf].every(Number.isInteger) ||
      claims.exp <= now || claims.iat < now - 240 || claims.iat > now + 15 || claims.nbf > now + 15) return false;
  const jwk = (await signingKeys()).find(k => k.kid === header.kid && k.kty === "RSA" &&
    (!k.use || k.use === "sig") && (!k.alg || k.alg === "RS256"));
  if (!jwk) return false;
  const key = createPublicKey({ format: "jwk", key: { kty: "RSA", n: jwk.n, e: jwk.e } });
  return verify("RSA-SHA256", Buffer.from(h + "." + p), key, Buffer.from(sig, "base64url"));
}

// This endpoint accepts no message, token, or recipient in its payload.
// Destinations are the existing staff bot and the existing LINE guest-service group.
export async function GET() {
  return Response.json({ status: "ready" }, { headers: { "Cache-Control": "no-store" } });
}

async function telegram(text: string): Promise<string> {
  const token = process.env.NUBO_TELEGRAM_BOT_TOKEN?.trim() ||
    (await readFile("/etc/secrets/NUBO_TELEGRAM_BOT_TOKEN", "utf8").catch(() => "")).trim();
  const chat = process.env.NUBO_TELEGRAM_CHAT_ID?.trim();
  if (!token || !chat || !/^-\d+$/.test(chat)) return "configuration";
  async function call(method: string, body: Record<string, unknown>) {
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    const r = await response.json();
    if (!response.ok || r.ok !== true || !r.result) throw new Error("telegram");
    return r.result;
  }
  let stage = "bot_lookup";
  try {
    const bot = await call("getMe", {});
    if (!bot.is_bot || digest(String(bot.username).toLowerCase()) !== botDigest)
      return "bot_mismatch";
    stage = "group_lookup";
    const group = await call("getChat", { chat_id: chat });
    if (!["group", "supergroup"].includes(group.type) || String(group.id) !== chat ||
        digest(String(group.title).normalize("NFKC").replace(/\s+/gu, "")) !== groupDigest)
      return "group_mismatch";
    stage = "membership";
    const self = await call("getChatMember", { chat_id: chat, user_id: bot.id });
    const allowed = self.status === "administrator" || self.status === "creator" ||
      (self.status === "member" && group.permissions?.can_send_messages !== false) ||
      (self.status === "restricted" && self.is_member === true && self.can_send_messages === true);
    if (!allowed || self.user?.id !== bot.id) return "not_writable";
    if (!text) return "matched";
    stage = "unconfirmed";
    const sent = await call("sendMessage", { chat_id: chat, text,
      link_preview_options: { is_disabled: true } });
    if (String(sent.chat?.id) !== chat || !Number.isSafeInteger(sent.message_id) || sent.message_id <= 0)
      return stage;
    return "accepted";
  } catch {
    return stage;
  }
}

async function line(text: string): Promise<string> {
  // Match the staff account and its one configured group. This uses the same
  // private bridge as guest services, without a second push on an unknown receipt.
  let auth = await getLineBridgeCredentials();
  if (!auth) {
    const url = process.env.NUBO_HOTEL_LINE_RELAY_URL?.trim();
    if (url && digest(url) === relayDigest) {
      // Wake the configured bridge publisher only. Do not send via this relay.
      await fetch(new URL("/health", url), { cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(25000) }).catch(() => null);
      await new Promise(resolve => setTimeout(resolve, 5500));
      auth = await getLineBridgeCredentials();
    }
  }
  if (!auth) return "missing_bridge";
  if (auth.targetIds.length !== 1) return "target_count";
  const id = auth.targetIds[0];
  if (!/^C[0-9a-f]{32}$/i.test(id)) return "not_group";
  const base = "https://api.line.me/v2/bot/";
  const headers = { Authorization: "Bearer " + auth.accessToken, "Content-Type": "application/json" };
  const opts = { headers, redirect: "error", cache: "no-store" } as const;
  const lookup = async (path: string) => {
    const response = await fetch(base + path, { ...opts, signal: AbortSignal.timeout(7500) });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  };
  let stage = "account";
  try {
    const bot = await lookup("info");
    if (!bot.userId || digest(String(bot.displayName).normalize("NFKC").replace(/\s+/gu, "")) !== "c7dec71d6b431b6b73be4f751bcca39f1ca7904998bdf3a3ca09550ad8baa32e")
      return "bot_mismatch";
    stage = "line_group";
    const group = await lookup("group/" + id + "/summary");
    if (!group.groupName?.trim() || group.groupId !== id) return "group_mismatch";
    stage = "quota";
    const quota = await lookup("message/quota");
    if (quota.type === "limited") {
      const consumption = await lookup("message/quota/consumption");
      if (!Number.isSafeInteger(quota.value) || !Number.isSafeInteger(consumption.totalUsage) ||
          consumption.totalUsage < 0) return "quota";
      if (consumption.totalUsage >= quota.value) return "exhausted";
    } else if (quota.type !== "none") return "quota";
    if (!text) return "configured";
    stage = "unconfirmed";
    const response = await fetch(base + "message/push", { ...opts, method: "POST",
      body: JSON.stringify({ to: id, messages: [{ type: "text", text }] }),
      signal: AbortSignal.timeout(12000) });
    if (response.status === 429) return "rate_limit";
    if (!response.ok) return response.status < 500 ? "not_accepted" : stage;
    const data = await response.json();
    return data.sentMessages?.length === 1 && data.sentMessages[0]?.id ? "accepted" : stage;
  } catch (error) {
    if (error instanceof Error && error.message === "429") return "rate_limit";
    if (error instanceof Error && error.message === "401") return "line_auth";
    return stage;
  }
}

const result = (status: string, code: number, lineStatus?: string, telegramStatus?: string) =>
  Response.json({ status, line: lineStatus, telegram: telegramStatus },
    { status: code, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  const mode = req.headers.get("x-notice-kind");
  const revision = req.headers.get("x-notice-revision") || "";
  if ((mode !== "check" && mode !== "booking" && mode !== "pms" && mode !== "test") ||
      !/^[a-f0-9]{40}$/.test(revision) || (req.headers.get("content-length") || "0") !== "0")
    return result("denied", 403);
  const audience = ["nubo-login-v1", mode, revision].join(":");
  if (!await authorized(req, audience, revision).catch(() => false)) return result("denied", 403);

  if (mode === "test" && Date.now() >= Date.UTC(2027, 0, 1, 16)) return result("expired", 403);

  // A private, serialized state transition is durable. Claim the signed commit
  // before either side effect as an additional guard against duplicate calls.
  if (mode !== "check") {
    try { await mkdir(join(tmpdir(), "staff-login-" + (mode === "test" ? "one-off-test" : revision)), { mode: 0o700 }); }
    catch { return result("already_claimed", 409); }
  }
  const timestamp = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
  const system = mode === "booking" ? "Booking 業者後台" : "NUBO PMS";
  let text = mode === "check" ? "" :
    "⚠️ 錦新館｜" + system + " 需要重新登入\n" + timestamp +
    "（台北時間）\n請館方在原工作視窗完成登入或驗證。請勿在群組傳送密碼或驗證碼。";
  if (mode === "test") text = "【錦新館通知測試】" + timestamp + "（台北時間）\n這是登入提醒測試，沒有發生登入異常，無需操作。";
  // A failure on one service must never retry or suppress the other.
  const [l, t] = await Promise.all([line(text).catch(() => "unconfirmed"),
    telegram(text).catch(() => "unconfirmed")]);
  const ok = mode === "check" ? l === "configured" && t === "matched" :
    l === "accepted" && t === "accepted";
  return result(ok ? "ok" : "partial", ok ? 200 : 502, l, t);
}
