"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const TAP_GAP_MS = 2000;

export default function NuboX1Entry({ children }: { children: ReactNode }) {
  const taps = useRef(0);
  const lastTap = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function tap() {
    const now = performance.now();
    if (now - lastTap.current >= TAP_GAP_MS) taps.current = 0;
    lastTap.current = now;
    window.clearTimeout(timer.current);
    taps.current += 1;
    if (taps.current === 5) {
      taps.current = 0;
      setRemaining(0);
      // The gesture only navigates. The destinations still require admin
      // sign-in on the web or the one-time Google Home setup code on X1.
      window.location.assign("NuboNative" in window ? "/smart-home" : "/admin");
      return;
    }
    setRemaining(taps.current >= 3 ? 5 - taps.current : 0);
    timer.current = window.setTimeout(() => {
      taps.current = 0;
      setRemaining(0);
    }, TAP_GAP_MS);
  }

  return (
    <footer className="nubo-kiosk-release" style={{ position: "relative" }}>
      <button type="button" className="nubo-release-entry" onClick={tap}>
        {children}
      </button>
      {remaining > 0 && <output className="nubo-release-hint">再點 {remaining} 次</output>}
    </footer>
  );
}
