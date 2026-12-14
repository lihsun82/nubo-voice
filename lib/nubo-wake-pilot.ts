// Room IDs are exact strings from a signed device session, never URL parameters.
export const PILOT_ROOM = "201";
export const sensitivityLabels = ["極低", "低", "標準", "高", "極高"] as const;
export type PilotSettings = { enabled: boolean; level: number };
export const defaultPilot: PilotSettings = {enabled: true, level: 3};

export function validLevel(level: unknown): level is number {
  return typeof level === "number" && Number.isInteger(level) && level >= 1 && level <= 5;
}

export function pilotLevel(room: string | null, settings: PilotSettings) {
  return room === PILOT_ROOM && settings.enabled && validLevel(settings.level) ? settings.level : undefined;
}

// Only an ephemeral device health code and applied level. Never transmit wake samples or events.
export const healthLabels = {
  loading: "正在載入辨識器", ready: "本機辨識待命中", busy: "通話或瀏覽中，暫停喚醒",
  off: "暫停待命", denied: "請在 201 房裝置授權麥克風", unsupported: "裝置暫不支援語音喚醒",
  failed: "啟動失敗，將自動重試", invalid: "喚醒詞無法使用", silent: "未收到有效聲音，請檢查麥克風",
  suspended: "請在 201 房裝置點按恢復收音",
} as const;
export type PilotState = keyof typeof healthLabels;
export type PilotReport = {state: PilotState; level: number; at: number};
export function decodeReport(raw: string | null, now: number): PilotReport | null {
  const match = /^([1-5])\.([a-z]{2,12})$/.exec(raw ?? "");
  return match && Object.hasOwn(healthLabels, match[2])
    ? {level: Number(match[1]), state: match[2] as PilotState, at: now} : null;
}
