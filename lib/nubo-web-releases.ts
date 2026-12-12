// Append one dated entry per feature release or fix. Rebuilding never bumps the version.
const baseVersion = 172;
const releases = [
  "2026-12-12 Live 在鈴響時準備連線，櫃檯本機問候於鈴響結束後先播放",
] as const;

export const NUBO_WEB_VERSION = ((baseVersion + releases.length) / 100).toFixed(2) + "V";
