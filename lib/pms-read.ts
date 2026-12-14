// Only for the two read-only inventory endpoints. Both attempts share the
// original four-second budget, including consumption of the response body.
export async function readInventory(fetcher: typeof fetch, url: string, init: RequestInit) {
  const signal = AbortSignal.timeout(4_000);
  const request = () => fetcher(url, { ...init, signal });
  const started = Date.now();
  try {
    const response = await request();
    if (![502, 504].includes(response.status) || Date.now() - started > 2500 || signal.aborted) return response;
    void response.body?.cancel().catch(() => undefined);
  } catch (error) {
    if (!(error instanceof TypeError) || signal.aborted || Date.now() - started > 2500) throw error;
  }
  await new Promise(resolve => setTimeout(resolve, 150));
  signal.throwIfAborted();
  return request();
}
