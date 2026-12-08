const district = "台中市北區一中商圈";
const localAlias = /一中商圈|一中街|台中一中|錦新街|新寶智慧酒店|ainubo|yi[ -]?zhong|^(?:台中市?(?:北區)?|一中|本館|酒店|旅館|飯店|這裡|目前位置|現址|當前位置|飯店周圍|附近|周邊|週邊|nearby|here|hotel|near me|current location)$/i;
const broad = /^(?:(?:台中市?|北區|一中(?:街|商圈|夜市)?|周邊|週邊|附近|有什麼|好吃的?|美食|餐廳|小吃|餐飲|推薦|店家|餐館|有沒有|吃的|嗎|[？?，, ]))+$/;
export function placeRequest(query: unknown, location: unknown) {
  const area = String(location ?? "").trim().replaceAll("臺","台");
  const local = !area || (localAlias.test(area.replace(/(?:附近|週邊|周邊|一帶|旁邊)$/,"") || area) && !/台北|台南|高雄|新北|台東|台西/.test(area));
  const words = String(query ?? "").trim().replaceAll("臺","台").slice(0,120);
  const food = /(吃|美食|餐廳|餐飲|小吃|餐館)/.test(words) && broad.test(words);
  return { query: food ? "美食餐廳" : words, location: local ? district : area, limit: 10, radiusMeters: 1800 };
}

type Place = { name: string; category: string; address: string; distanceMeters: number;
  rating?: number; provider?: string; mapsUrl: string };
let latest: AbortController | undefined;

// Both the voice tool and the on-screen food shortcut populate the same list.
// Ignore late results when a guest has already requested another search.
export async function showNearby(query: unknown, location?: unknown) {
  latest?.abort();
  const controller = latest = new AbortController();
  const body = placeRequest(query, location);
  const publish = (results: Place[], state: string, area = body.location) => {
    window.dispatchEvent(new CustomEvent("nubo:nearby-results", {
      detail: { query: body.query, location: area, results, state },
    }));
  };
  publish([], "loading");
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch("/api/places/search", { method:"POST", cache:"no-store",
      headers: { "Content-Type":"application/json" }, body: JSON.stringify(body), signal: controller.signal });
    if (!response.ok) throw new Error("map unavailable");
    const data = await response.json();
    if (controller !== latest) return { ok:false, error:"superseded" };
    if (!data.ok || !Array.isArray(data.results)) throw new Error("invalid response");
    const seen = new Set<string>();
    const results: Place[] = data.results.filter((p: Place) => {
      if (!p || typeof p.name !== "string" || !p.name.trim() || !Number.isFinite(p.distanceMeters) ||
          p.distanceMeters < 0 || p.distanceMeters > body.radiusMeters) return false;
      const key = p.name.normalize("NFKC").replace(/\s/g,"").toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0,10);
    const area = data.resolvedLocation || body.location;
    publish(results, results.length ? "ready" : "empty", area);
    return { ok: !!results.length, location: area, resultCount: results.length,
      results: results.map(({name,category,distanceMeters}) => ({name,category,distanceMeters})),
      message: results.length ? "已在下方列出，從清單介紹兩三家，距離為搜尋中心直線距離。未核實營業時間。" :
        "地圖沒有符合結果，請詢問是否改找其他類型，不轉櫃檯。" };
  } catch {
    if (controller !== latest) return { ok:false, error:"superseded" };
    publish([], "error");
    return { ok:false, error:"map_unavailable", message:"地圖暫時無法查詢，下方可手動開啟地圖。不要聲稱已聯絡店家或要求櫃檯確認。" };
  } finally {
    window.clearTimeout(timeout);
    if (latest === controller) latest = undefined;
  }
}
