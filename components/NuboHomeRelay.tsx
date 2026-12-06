"use client";

import { useEffect } from "react";
import { getGoogleHomeStatus, controlGoogleHome, listGoogleHomeDevices, type GoogleHomePayload } from "@/lib/google-home-native";
import { homeItems, targetCount, type HomeJob } from "@/lib/home-remote";
import { homeSetup } from "@/lib/nubo-home-setup";

const flag = "nubo_x1_web_control";
const startEvent = "nubo:remote-start";
export async function startRelay(token: string) {
  localStorage.setItem(flag, "pending");
  try {
    const data = await homeSetup({ action: "enableRelay", token });
    if (data.enabled !== true) throw new Error("無法啟用網頁控制。");
  } catch (e) {
    localStorage.removeItem(flag);
    throw e;
  }
  localStorage.setItem(flag, "yes");
  window.dispatchEvent(new Event(startEvent));
}

export function hasRelay() {
  try { return localStorage.getItem(flag) === "yes"; } catch { return false; }
}

// Only a paired Android WebView listens. Neither the guest page nor its
// JavaScript receives administrator credentials. No offline command queue.
export default function NuboHomeRelay() {
  useEffect(() => {
    let running = false;
    let closed = false;
    let waiting: AbortController | undefined;
    let retry: number | undefined;
    let previous: GoogleHomePayload | undefined;
    const active = () => !closed && document.visibilityState === "visible" && hasRelay() &&
      getGoogleHomeStatus().mode === "native";
    async function execute(job?: HomeJob) {
      let scan: GoogleHomePayload | undefined;
      let count = 0;
      let success = false;
      try {
        scan = await listGoogleHomeDevices();
        const items = homeItems(scan);
        if (!job || job.action === "scan") success = true;
        else {
          const { action, target } = job;
          if (!target || targetCount(items, target, action) !== job.count || !job.count)
            throw new Error("target changed");
          // Compare native IDs locally, so replacing a device with a like-named
          // one requires an explicit rescan. Never transmit IDs to the server.
          const selected = (scan.devices ?? []).filter((d,i) => d.structure === target.structure &&
            d.room === target.room && (!target.device || d.device === target.device) && items[i][action]);
          if (selected.length !== job.count || !selected.every(d => d.deviceId && d.structureId && previous?.devices?.some(old =>
            old.deviceId === d.deviceId && old.structureId === d.structureId && old.roomId === d.roomId &&
            old.device === d.device && old.room === d.room && old.structure === d.structure)))
            throw new Error("stale inventory");
          if (!active() || !(await homeSetup({ action: "claim", job: job.id })).allowed)
            throw new Error("expired");
          const deadline = performance.now() + 15_000;
          for (const d of selected) {
            if (!active() || performance.now() > deadline || getGoogleHomeStatus().mode !== "native") break;
            const result = await controlGoogleHome({ nativeOnly: true, action, room: d.room, device: d.device });
            if (result.controlled !== 1 || result.failures?.length) break;
            count++;
          }
          success = count === job.count;
        }
      } catch { /* Unknown outcomes must not be reported as success or retried. */ }
      previous = scan;
      await homeSetup({ action: "report", job: job?.id, devices: scan ? homeItems(scan) : null, count, success });
    }
    async function run() {
      if (running || !active()) return;
      running = true;
      try {
        if (!previous) await execute();
        while (active()) {
          waiting = new AbortController();
          const abort = waiting;
          const timer = window.setTimeout(() => abort.abort(), 22_000);
          const response = await homeSetup({ action: "listen" }, abort.signal).finally(() => window.clearTimeout(timer));
          waiting = undefined;
          if (response.job && active()) await execute(response.job);
          if (!("job" in response)) break;
        }
      } catch (error) {
        if (error instanceof Error && error.name === "HomeSessionExpired") localStorage.removeItem(flag);
        previous = undefined;
      } finally {
        running = false;
        if (active()) retry = window.setTimeout(run, 2400);
      }
    }
    function changed() {
      if (active()) void run();
      else waiting?.abort();
    }
    const events = [startEvent, "nubo-native-ready", "pageshow", "online"];
    for (const event of events) window.addEventListener(event, changed);
    document.addEventListener("visibilitychange", changed);
    void run();
    return () => {
      closed = true;
      window.clearTimeout(retry);
      waiting?.abort();
      for (const event of events) window.removeEventListener(event, changed);
      document.removeEventListener("visibilitychange", changed);
    };
  }, []);
  return null;
}
