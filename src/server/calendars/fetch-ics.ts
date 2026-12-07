import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { normaliseIcsUrl } from "@/lib/ics";

export const ICS_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export class IcsFetchError extends Error {
  constructor(public reason: "blocked_address" | "link_expired" | "not_a_calendar" | "too_large" | "failed") {
    super(reason);
    this.name = "IcsFetchError";
  }
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. Exported for tests. */
export function isPrivateAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  if (v === 6) {
    const x = address.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe[89ab]|ff)/.test(x);
  }
  return true;
}

type Deps = { fetch?: typeof fetch; lookup?: (host: string) => Promise<{ address: string }[]> };

async function assertPublic(url: URL, lookup: NonNullable<Deps["lookup"]>) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new IcsFetchError("blocked_address");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host).catch(() => []);
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw new IcsFetchError("blocked_address");
}

/**
 * Fetches a calendar link owned by the owner, server-side. Only https to public hosts; each redirect is
 * checked again; the body is capped while it streams. Never logs the URL (it is a secret).
 */
export async function fetchIcs(rawUrl: string, deps: Deps = {}): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? ((host: string) => dnsLookup(host, { all: true }));
  const first = normaliseIcsUrl(rawUrl);
  if (!first) throw new IcsFetchError("blocked_address");
  let url = new URL(first);
  for (let hop = 0; ; hop++) {
    await assertPublic(url, lookup);
    const response = await doFetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { Accept: "text/calendar" } }).catch(() => {
      throw new IcsFetchError("failed");
    });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      const target = next ? normaliseIcsUrl(new URL(next, url).toString()) : null;
      if (!target || hop >= MAX_REDIRECTS) throw new IcsFetchError("failed");
      url = new URL(target);
      continue;
    }
    if (response.status === 404 || response.status === 401 || response.status === 403 || response.status === 410) throw new IcsFetchError("link_expired");
    if (!response.ok || !response.body) throw new IcsFetchError("failed");
    const text = await readCapped(response.body);
    if (!text.includes("BEGIN:VCALENDAR")) throw new IcsFetchError("not_a_calendar");
    return text;
  }
}

async function readCapped(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > ICS_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new IcsFetchError("too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
