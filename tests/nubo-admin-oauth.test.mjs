import test from "node:test";
import assert from "node:assert/strict";
import {
  createGoogleAdminAuthUrl,
  createGoogleAdminReturnUrl,
  verifyGoogleAdminOAuthState,
} from "../lib/nubo-admin-auth.ts";

const ENV = {
  GOOGLE_CLIENT_ID: "admin-test.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  GOOGLE_REDIRECT_URI: "https://nubo.example.invalid/api/google/oauth/callback",
  NUBO_PUBLIC_URL: "https://nubo.example.invalid",
  NUBO_ADMIN_SESSION_SECRET: "0123456789abcdef0123456789abcdef",
};

function withEnv(run) {
  const previous = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  return Promise.resolve(run()).finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("mobile admin login uses a signed redirect flow with minimal identity scopes", () => withEnv(async () => {
  const url = new URL(await createGoogleAdminAuthUrl());
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("redirect_uri"), ENV.GOOGLE_REDIRECT_URI);
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert.equal(url.searchParams.get("prompt"), "select_account");
  const state = url.searchParams.get("state");
  assert.ok(state?.startsWith("nubo-admin-v1."));
  const verified = await verifyGoogleAdminOAuthState(state);
  assert.equal(verified.kind, "nubo-admin");
  assert.equal(url.searchParams.get("nonce"), verified.nonce);
}));

test("tampering with the admin OAuth state is rejected", () => withEnv(async () => {
  const url = new URL(await createGoogleAdminAuthUrl());
  const state = url.searchParams.get("state");
  await assert.rejects(() => verifyGoogleAdminOAuthState(`${state}x`), /狀態無效/);
}));

test("admin OAuth always returns to the public NUBO host instead of Railway's internal host", () => withEnv(() => {
  process.env.NUBO_PUBLIC_URL = "http://0.0.0.0:8080";
  assert.equal(
    createGoogleAdminReturnUrl("success").toString(),
    "https://nubo.example.invalid/admin?login=success",
  );
  assert.equal(
    createGoogleAdminReturnUrl("failed").toString(),
    "https://nubo.example.invalid/admin?login_error=failed",
  );
}));
