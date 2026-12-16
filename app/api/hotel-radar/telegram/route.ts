import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const issuer = "https://token.actions.githubusercontent.com";
// Pin the repository ID, owner ID and full workflow_ref. Public source does
// not need the private project name, destination title or the dashboard URL.
const workflowDigest = "33c5ce024d4bc2e14feda1e92c8e866dd40a134d820d258be2ad9132eb979114";
const botDigest = "b863f0a78be032654ff9ef4b6f661615dda7361b46acb058dbad1616e12a4739";
const groupDigest = "6a9db0e3188c8abe96b4cbe43be3e3bef25c59d67b8522c2fcd04b504d0e80c0";
const linkDigest = "e4a83aeb33bb0f136bf37177464072f64dd6713be63dac5e91e11d176ad47aeb";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const reply = (status: string, code = 200, messageId?: number) =>
  Response.json({ status, messageId }, { status: code, headers: { "Cache-Control": "no-store" } });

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

async function authorized(req: Request, audience: string): Promise<boolean> {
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
      claims.event_name !== "push" || claims.ref !== "refs/heads/main" ||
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

// Public readiness for cold starts, without checking or exposing bot settings.
export async function GET() { return reply("ready"); }

export async function POST(req: Request) {
  const mode = req.headers.get("x-radar-mode");
  if (mode !== "check" && mode !== "send") return reply("denied", 403);
  const taipei = new Date(Date.now() + 8 * 3600_000).toISOString();
  const day = taipei.slice(0, 10);
  const audience = ["nubo-radar-v1", mode, day].join(":");
  if (!await authorized(req, audience).catch(() => false)) return reply("denied", 403);
  const text = req.headers.get("x-radar-link") || "";
  if (mode === "send" && (taipei.slice(11, 13) !== "07" || digest(text) !== linkDigest))
    return reply("outside_policy", 409);
  const token = process.env.NUBO_TELEGRAM_BOT_TOKEN?.trim() ||
    (await readFile("/etc/secrets/NUBO_TELEGRAM_BOT_TOKEN", "utf8").catch(() => "")).trim();
  const chat = process.env.NUBO_TELEGRAM_CHAT_ID?.trim();
  if (!token || !chat || !/^-\d+$/.test(chat)) return reply("configuration", 503);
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
      return reply("bot_mismatch", 409);
    stage = "group_lookup";
    const group = await call("getChat", { chat_id: chat });
    if (!["group", "supergroup"].includes(group.type) || String(group.id) !== chat ||
        digest(String(group.title).normalize("NFKC").replace(/\s+/gu, "")) !== groupDigest)
      return reply("group_mismatch", 409);
    stage = "membership";
    const self = await call("getChatMember", { chat_id: chat, user_id: bot.id });
    const allowed = self.status === "administrator" || self.status === "creator" ||
      (self.status === "member" && group.permissions?.can_send_messages !== false) ||
      (self.status === "restricted" && self.is_member === true && self.can_send_messages === true);
    if (!allowed || self.user?.id !== bot.id) return reply("not_writable", 409);
    if (mode === "check") return reply("matched");
    // The immutable daily request in the private repository is the durable
    // record. Also block concurrent submissions on the running instance.
    stage = "deduplication";
    try { await mkdir(join(tmpdir(), "nubo-radar-" + day), { mode: 0o700 }); }
    catch { return reply("already_claimed", 409); }
    stage = "delivery_uncertain";
    const sent = await call("sendMessage", { chat_id: chat, text,
      link_preview_options: { is_disabled: true } });
    if (String(sent.chat?.id) !== chat || !Number.isSafeInteger(sent.message_id) || sent.message_id <= 0)
      return reply(stage, 502);
    return reply("delivered", 200, sent.message_id);
  } catch {
    // Never echo a request URL, Telegram response or authorization header.
    return reply(stage, 502);
  }
}
