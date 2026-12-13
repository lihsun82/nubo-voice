// Append one dated entry per feature release or fix. Rebuilding never bumps the version.

const baseVersion = 172;
const releases = [
  "2026-12-12 Live 在鈴響時準備連線，櫃檯本機問候於鈴響結束後先播放",
  "2026-12-12 新增 AI-NUBO、敦叡、永元、聰泰與 AINUBO HOTEL 旅客知識庫",
  "2026-12-12 精簡校正寶佳、永彰、永元、聰泰與敦叡企業關係及產品介紹",
  "2026-12-12 強化國內外即時時事、現任首長、任命與產業趨勢查證路由",
  "2026-12-12 台語首長問句正規化，臺中市長從市府現行簡歷查證及搜尋備援",
  "2026-12-12 強化全球即時情報、多來源查證、趨勢分析與搜尋備援（1.78V）",
  "2026-12-12 即時查詢並行、逾時分流與新聞標題備援",
  "2026-12-12 新增獨立開關 Face Wake 櫃檯自動迎賓測試版（1.80V；預設關閉）",
  "2026-12-13 上線櫃檯換人迎賓、Live 自動接話及無回應待命（1.80.3V）",
  "2026-12-13 迎賓控制移至後台，已授權櫃檯自動待命（1.80.4V）",
  "2026-12-13 櫃檯通話人臉離開自動掛斷與後台秒數設定",
  "2026-12-13 配對櫃檯使用 NUBO Avatar V5，依助理語音與字幕時間同步嘴型",
] as const;

export const NUBO_WEB_VERSION = ((baseVersion + releases.length - 2) / 100).toFixed(2) + "V";
