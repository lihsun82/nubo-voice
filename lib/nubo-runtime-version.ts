import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

let cachedRuntimeVersion = "";

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function readBuildId() {
  try {
    return readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * Stable for one deployed Web runtime and different for the next deployment.
 * Railway's deployment id is preferred so an intentional rollback still
 * produces a new value even when it points at an older Git commit.
 */
export function getNuboRuntimeVersion() {
  if (cachedRuntimeVersion) return cachedRuntimeVersion;

  const source = [
    process.env.NUBO_RUNTIME_VERSION,
    process.env.RAILWAY_DEPLOYMENT_ID,
    process.env.RAILWAY_GIT_COMMIT_SHA,
    process.env.RENDER_GIT_COMMIT,
    process.env.VERCEL_GIT_COMMIT_SHA,
    readBuildId(),
  ].find((value) => typeof value === "string" && value.trim().length > 0)?.trim();

  cachedRuntimeVersion = source ? `web-${fingerprint(source)}` : "web-local";
  return cachedRuntimeVersion;
}
