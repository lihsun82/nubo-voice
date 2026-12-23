"use client";
import { useDeskText } from "@/components/NuboDeskText";

import { useEffect, useState, useRef, type MouseEventHandler } from "react";
import { useNuboKioskLanguage } from "@/lib/nubo-kiosk-language";

const COPY = {
  zh: { places: "店家", location: "目前位置", heading: (query: string, location: string) => `${location}附近的${query}`, distance: (meters: number) => `約 ${meters} 公尺` },
  en: { places: "Places", location: "your location", heading: (query: string, location: string) => `${query} near ${location}`, distance: (meters: number) => `About ${meters} m` },
  ja: { places: "お店", location: "現在地", heading: (query: string, location: string) => `${location}周辺の${query}`, distance: (meters: number) => `約 ${meters} m` },
  ko: { places: "매장", location: "현재 위치", heading: (query: string, location: string) => `${location} 주변 ${query}`, distance: (meters: number) => `약 ${meters} m` },
  vi: { places: "Địa điểm", location: "vị trí hiện tại", heading: (query: string, location: string) => `${query} gần ${location}`, distance: (meters: number) => `Khoảng ${meters} m` },
};

type NearbyPlace = {
  name: string;
  address?: string;
  distanceMeters?: number;
  category?: string;
  mapsUrl?: string;
  rating?: number;
  provider?: string;
};

type NearbyResult = {
  query: string;
  location: string;
  results: NearbyPlace[];
  state?: "ready" | "loading" | "empty" | "error";
};

const labels = {
  zh: ["地圖搜尋中…", "找不到符合條件的店家", "暫時無法取得地圖資料", "關閉清單", "直線距離"],
  en: ["Searching maps…", "No matching places", "Map search unavailable", "Close list", "Straight-line distance"],
  ja: ["地図を検索中…", "該当なし", "地図を取得できません", "閉じる", "直線距離"],
  ko: ["지도 검색 중…", "검색 결과 없음", "지도 검색 실패", "닫기", "직선 거리"],
  vi: ["Đang tìm…", "Không có kết quả", "Bản đồ tạm thời không khả dụng", "Đóng", "Khoảng cách đường thẳng"],
};

function mapLink(place: NearbyPlace, area: string) {
  const url = place.mapsUrl;
  if (url && /^https:\/\/(?:www\.google\.com\/maps(?:[/?]|$)|maps\.google\.com\/|maps\.app\.goo\.gl\/)/i.test(url)) return url;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place.name + " " + (place.address || area));
}

export function NuboNearbyResults({onMap}: {onMap?: MouseEventHandler<HTMLAnchorElement>}) {
  const display=useDeskText();
  const panel = useRef<HTMLElement>(null);
  const [search, setSearch] = useState<NearbyResult | null>(null);
  const { language } = useNuboKioskLanguage();
  const copy = COPY[language];

  useEffect(() => {
    let clearTimer: number | null = null;
    const onResults = (event: Event) => {
      const detail = (event as CustomEvent<NearbyResult>).detail;
      if (!detail || !Array.isArray(detail.results)) return;
      const results = detail.results
        .filter((place) => place && typeof place.name === "string" && place.name.trim())
        .slice(0, 10);
      setSearch({
        query: String(detail.query || ""),
        location: String(detail.location || ""),
        results, state: detail.state,
      });
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => setSearch(null), 120_000);
    };
    window.addEventListener("nubo:nearby-results", onResults);
    return () => {
      window.removeEventListener("nubo:nearby-results", onResults);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, []);

  useEffect(() => {
    if (!search || !panel.current) return;
    const list = panel.current.querySelector("ol");
    if (list) list.scrollTop = 0;
    panel.current.scrollIntoView({block:"nearest", behavior:"instant"});
  }, [search]);

  if (!search) return null;
  const [loading, empty, error, close, distance] = labels[language];
  const heading = copy.heading(display(search.query || copy.places), display(search.location || copy.location));
  const google = search.results.some(p => p.provider === "google");
  const osm = search.results.some(p => p.provider === "osm");
  return (
    <section className="nubo-nearby-results" ref={panel} aria-live="polite" aria-label={heading}>
      <div className="nearby-head">
        <h2>{heading}{search.results.length ? ` (${search.results.length})` : ""}</h2>
        <button type="button" aria-label={close} onClick={() => setSearch(null)}>×</button>
      </div>
      {search.results.length ? <>
        <ol>
          {search.results.map((place, index) => (
            <li key={place.name + index}>
              <a href={mapLink(place, search.location)} target="_blank" rel="noopener noreferrer" onClick={onMap}>
                <strong>{display(place.name)} ↗</strong>
                <span>{[place.category && display(place.category), typeof place.rating === "number" ? "★ " + place.rating.toFixed(1) : "",
                  typeof place.distanceMeters === "number" ? copy.distance(Math.round(place.distanceMeters)) : ""].filter(Boolean).join(" · ")}</span>
                {place.address && <span>{display(place.address)}</span>}
              </a>
            </li>
          ))}
        </ol>
        <small>{distance} · {google && "Google Maps "}{osm && <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>}</small>
      </> : search.state === "loading" ? <span>{loading}</span> :
        <span>{search.state === "error" ? error : empty} · <a href={mapLink({name:search.query},search.location)} target="_blank" rel="noopener noreferrer" onClick={onMap}>Google Maps ↗</a></span>}
    </section>
  );
}
