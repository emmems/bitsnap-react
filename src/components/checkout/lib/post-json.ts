/**
 * A POST of the cart whose answer only adds something to the cart. Never
 * throws: a failed or slow request, or an answer `parse` does not know, is
 * `null`, and the cart stays as it is without it.
 */
export async function postJson<T>(
  url: string,
  init: { headers: Record<string, string>; body: string },
  parse: (body: unknown) => T | null,
  timeoutMs: number,
): Promise<T | null> {
  const controller = typeof AbortController === "undefined" ? undefined : new AbortController();
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: init.headers,
      body: init.body,
      signal: controller?.signal,
    });
    return response.ok ? parse(await response.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
