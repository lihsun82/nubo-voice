// Only equipment health crosses the network. Presence, landmarks and call
// state stay on this screen. The server accepts only these fixed codes.
export const deskHealth = {
  checking: "確認裝置中",
  permission: "相機或麥克風未授權",
  unsupported: "瀏覽器不支援偵測",
  opening: "正在啟動鏡頭",
  camera: "鏡頭無法啟動或已中斷",
  loading: "鏡頭已啟動，正在載入偵測引擎",
  first: "引擎已載入，等待第一張畫面",
  engine: "偵測引擎未能啟動",
  stalled: "畫面或偵測回應中斷",
  network: "無法確認迎賓設定",
  paused: "偵測暫停",
  running: "鏡頭及人臉偵測正常",
} as const;
export type DeskHealth = keyof typeof deskHealth;
export type DeskReport = { key: string; state: DeskHealth; seen: number };
export function isDeskHealth(value: unknown): value is DeskHealth {
  return typeof value === "string" && Object.hasOwn(deskHealth, value);
}
export const staleMs = 15_000;
