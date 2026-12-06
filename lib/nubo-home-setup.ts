"use client";

export async function homeSetup(body?: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch("/api/admin/google-home-code", {
    method: body ? "POST" : "GET", cache: "no-store",
    headers: body ? { "Content-Type": "application/json", "x-nubo-admin-action": "1" } : {},
    body: body && JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout?.(body?.action === "remote" ? 40_000 : 10_000),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "無法讀取 X1 配對狀態。");
    if (response.status === 401) error.name = "HomeSessionExpired";
    throw error;
  }
  return data;
}
