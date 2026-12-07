import { promises as fs } from "node:fs";
import path from "node:path";
import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

const COOKIE_NAME = "nubo_admin_session";
const SESSION_MS = 7 * 24 * 60 * 60_000;
const ADMIN_OAUTH_STATE_PREFIX = "nubo-admin-v1.";
const ADMIN_OAUTH_STATE_MS = 10 * 60_000;
const SECRET_FILE = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data"), "nubo-admin-session-key");
let cachedSecret: string | null = null;
let cachedKeys: { expiresAt: number; keys: Array<Record<string, string>> } | null = null;

function ownerEmail() {
  return (process.env.NUBO_ADMIN_GOOGLE_EMAIL || "").trim().toLowerCase();
}

async function sessionSecret() {
  const configured = process.env.NUBO_ADMIN_SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) return configured;
  if (cachedSecret) return cachedSecret;
  try {
    cachedSecret = (await fs.readFile(SECRET_FILE, "utf8")).trim();
    if (cachedSecret.length >= 32) return cachedSecret;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await fs.mkdir(path.dirname(SECRET_FILE), { recursive: true });
  const generated = randomBytes(48).toString("base64url");
  try {
    await fs.writeFile(SECRET_FILE, generated, { flag: "wx", mode: 0o600 });
    cachedSecret = generated;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    cachedSecret = (await fs.readFile(SECRET_FILE, "utf8")).trim();
  }
  return cachedSecret;
}

async function googleKeys() {
  if (cachedKeys && cachedKeys.expiresAt > Date.now()) return cachedKeys.keys;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("無法取得 Google 驗證金鑰");
  const payload = await response.json() as { keys?: Array<Record<string, string>> };
  if (!Array.isArray(payload.keys)) throw new Error("Google 驗證金鑰格式錯誤");
  cachedKeys = { keys: payload.keys, expiresAt: Date.now() + 45 * 60_000 };
  return payload.keys;
}

function decodeJwtPart(value: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
}

export async function verifyGoogleAdminCredential(credential: string, expectedNonce?: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const allowedEmail = ownerEmail();
  if (!clientId || !allowedEmail) throw new Error("Google 後台登入尚未設定");
  if (credential.length > 12000) throw new Error("Google 登入憑證無效");
  const parts = credential.split(".");
  if (parts.length !== 3) throw new Error("Google 登入憑證無效");
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Google 登入簽章無效");
  const key = (await googleKeys()).find((item) => item.kid === header.kid && item.kty === "RSA");
  if (!key || !verify(
    "RSA-SHA256",
    Buffer.from(parts[0] + "." + parts[1]),
    createPublicKey({ key: key as JsonWebKey, format: "jwk" }),
    Buffer.from(parts[2], "base64url"),
  )) throw new Error("Google 登入簽章無效");
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== clientId ||
    (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") ||
    typeof claims.exp !== "number" || claims.exp <= now ||
    (typeof claims.nbf === "number" && claims.nbf > now) ||
    (expectedNonce !== undefined && claims.nonce !== expectedNonce) ||
    claims.email_verified !== true ||
    typeof claims.sub !== "string" || !claims.sub ||
    typeof claims.email !== "string" || claims.email.toLowerCase() !== allowedEmail
  ) throw new Error("這個 Google 帳號沒有 NUBO 後台權限");
  return { email: claims.email.toLowerCase(), sub: claims.sub };
}

type GoogleAdminOAuthState = {
  kind: "nubo-admin";
  nonce: string;
  csrf: string;
  expiresAt: number;
};

function googleAdminOAuthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const publicUrl = process.env.NUBO_PUBLIC_URL?.trim() || "https://nubo.ainubo.com";
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim()
    || new URL("/api/google/oauth/callback", publicUrl).toString();
  if (!clientId || !clientSecret) throw new Error("Google 後台登入尚未設定");
  return { clientId, clientSecret, redirectUri };
}

async function signGoogleAdminOAuthState(value: GoogleAdminOAuthState) {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  const mac = createHmac("sha256", await sessionSecret()).update(payload).digest("base64url");
  return `${ADMIN_OAUTH_STATE_PREFIX}${payload}.${mac}`;
}

export function isGoogleAdminOAuthState(value: string | null): value is string {
  return typeof value === "string" && value.startsWith(ADMIN_OAUTH_STATE_PREFIX);
}

export async function verifyGoogleAdminOAuthState(value: string) {
  if (!isGoogleAdminOAuthState(value)) throw new Error("Google 登入狀態無效");
  const parts = value.slice(ADMIN_OAUTH_STATE_PREFIX.length).split(".");
  if (parts.length !== 2) throw new Error("Google 登入狀態無效");
  const expected = createHmac("sha256", await sessionSecret()).update(parts[0]).digest();
  const received = Buffer.from(parts[1], "base64url");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new Error("Google 登入狀態無效");
  }
  const state = decodeJwtPart(parts[0]);
  if (
    state.kind !== "nubo-admin" ||
    typeof state.nonce !== "string" || !state.nonce ||
    typeof state.csrf !== "string" || !state.csrf ||
    typeof state.expiresAt !== "number" || state.expiresAt <= Date.now()
  ) throw new Error("Google 登入狀態已過期");
  return {
    kind: "nubo-admin" as const,
    nonce: state.nonce,
    csrf: state.csrf,
    expiresAt: state.expiresAt,
  };
}

export async function createGoogleAdminAuthUrl() {
  const { clientId, redirectUri } = googleAdminOAuthConfig();
  const nonce = randomBytes(24).toString("base64url");
  const state = await signGoogleAdminOAuthState({
    kind: "nubo-admin",
    nonce,
    csrf: randomBytes(24).toString("base64url"),
    expiresAt: Date.now() + ADMIN_OAUTH_STATE_MS,
  });
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    nonce,
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function createGoogleAdminReturnUrl(result: "success" | "cancelled" | "failed") {
  const canonicalUrl = process.env.GOOGLE_REDIRECT_URI?.trim()
    || process.env.NUBO_PUBLIC_URL?.trim()
    || "https://nubo.ainubo.com";
  const target = new URL("/admin", new URL(canonicalUrl).origin);
  if (result === "success") target.searchParams.set("login", "success");
  else target.searchParams.set("login_error", result);
  return target;
}

export async function exchangeGoogleAdminCode(code: string, stateValue: string) {
  const state = await verifyGoogleAdminOAuthState(stateValue);
  const { clientId, clientSecret, redirectUri } = googleAdminOAuthConfig();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json() as { id_token?: string; error?: string };
  if (!response.ok || !payload.id_token) {
    throw new Error(payload.error || "Google 登入交換失敗");
  }
  return verifyGoogleAdminCredential(payload.id_token, state.nonce);
}

export function isSameOriginAdminWrite(request: NextRequest) {
  return request.headers.get("x-nubo-admin-action") === "1" && isSameOriginRequest(request);
}

export function isSameOriginRequest(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const source = new URL(origin);
    const publicOrigin = new URL(process.env.NUBO_PUBLIC_URL || "https://nubo.ainubo.com").origin;
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const sameHost = forwardedHost && source.host.toLowerCase() === forwardedHost.toLowerCase();
    return source.origin === publicOrigin || Boolean(sameHost && source.protocol === "https:");
  } catch {
    return false;
  }
}

export async function setAdminSession(response: NextResponse, identity: { email: string; sub: string }) {
  const payload = Buffer.from(JSON.stringify({
    email: identity.email, sub: identity.sub, expiresAt: Date.now() + SESSION_MS,
  })).toString("base64url");
  const mac = createHmac("sha256", await sessionSecret()).update(payload).digest("base64url");
  response.cookies.set(COOKIE_NAME, payload + "." + mac, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: SESSION_MS / 1000,
  });
}

export function clearAdminSession(response: NextResponse) {
  response.cookies.set(COOKIE_NAME, "", {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0,
  });
}

type SessionRequest = { cookies: Pick<NextRequest["cookies"], "get"> };

export async function getAdminSession(request: SessionRequest) {
  const raw = request.cookies.get(COOKIE_NAME)?.value || "";
  const parts = raw.split(".");
  if (parts.length !== 2 || !ownerEmail()) return null;
  const expected = createHmac("sha256", await sessionSecret()).update(parts[0]).digest();
  const received = Buffer.from(parts[1], "base64url");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const payload = decodeJwtPart(parts[0]);
    if (
      payload.email !== ownerEmail() ||
      typeof payload.sub !== "string" || !payload.sub ||
      typeof payload.expiresAt !== "number" || payload.expiresAt <= Date.now()
    ) return null;
    return { email: payload.email as string, sub: payload.sub };
  } catch {
    return null;
  }
}

const DEVICE_COOKIE_NAME = "nubo_guest_device";
const DEVICE_SESSION_MS = 180 * 24 * 60 * 60_000;

export type GuestDeviceSession = { id: string; room: string | null; expiresAt: number };

export async function setGuestDeviceSession(response: NextResponse, room: string | null = null) {
  await writeDeviceCookie(response, randomBytes(16).toString("hex"), room);
}

// Only a successful room call can extend an existing, still-valid pairing.
// Keep the device id stable for the hotel device list. Never renew admin login.
export async function renewActiveVoiceDevice(response: NextResponse, device: GuestDeviceSession) {
  const remaining = device.expiresAt - Date.now();
  if (device.room && remaining > 0 && remaining < 30 * 24 * 60 * 60_000) {
    await writeDeviceCookie(response, device.id, device.room);
  }
}

async function writeDeviceCookie(response: NextResponse, id: string, room: string | null) {
  const payload = Buffer.from(JSON.stringify({
    id, room,
    expiresAt: Date.now() + DEVICE_SESSION_MS,
  })).toString("base64url");
  const mac = createHmac("sha256", await sessionSecret()).update(payload).digest("base64url");
  response.cookies.set(DEVICE_COOKIE_NAME, payload + "." + mac, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: DEVICE_SESSION_MS / 1000,
  });
}

export async function getGuestDeviceSession(request: SessionRequest): Promise<GuestDeviceSession | null> {
  const raw = request.cookies.get(DEVICE_COOKIE_NAME)?.value || "";
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const expected = createHmac("sha256", await sessionSecret()).update(parts[0]).digest();
  const received = Buffer.from(parts[1], "base64url");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const payload = decodeJwtPart(parts[0]);
    if (typeof payload.id !== "string" || !payload.id ||
        typeof payload.expiresAt !== "number" || payload.expiresAt <= Date.now()) return null;
    return { id: payload.id, room: typeof payload.room === "string" && payload.room ? payload.room : null, expiresAt: payload.expiresAt };
  } catch {
    return null;
  }
}

export async function hasGuestDeviceSession(request: NextRequest) {
  return Boolean(await getGuestDeviceSession(request));
}
