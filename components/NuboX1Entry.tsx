"use client";

import { useRef, type ReactNode } from "react";

export default function NuboX1Entry({ children }: { children: ReactNode }) {
  const taps = useRef<number[]>([]);
  function tap() {
    // Keep the guest home unchanged. Only an embedded X1 can enter the
    // locked setup screen. Stay in this WebView so NuboNative is preserved.
    if (!("NuboNative" in window)) return;
    const now = Date.now();
    taps.current = [...taps.current.filter(t => now - t < 4000), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      window.location.assign("/smart-home");
    }
  }
  return <footer className="nubo-kiosk-release" onClick={tap}
    style={{ touchAction: "manipulation", userSelect: "none" }}>{children}</footer>;
}
