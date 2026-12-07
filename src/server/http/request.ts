// Pure request checks, shared by route handlers and tested directly.

/** True when a state-changing request comes from this app's own origin (or carries no Origin, e.g. curl). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  // Compare with the host the browser addressed (proxies like Vercel set x-forwarded-host);
  // request.url can be rewritten internally and isn't reliable for this.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** A same-site path to send the owner back to; anything else (including "//host") falls back. */
export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}
