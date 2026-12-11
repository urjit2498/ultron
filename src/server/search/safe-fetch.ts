import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress } from "@/server/calendars/fetch-ics";

export const PAGE_MAX_BYTES = 1024 * 1024;
const PAGE_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;

export class PageFetchError extends Error {
  constructor(public reason: "not_https" | "blocked_address" | "too_large" | "not_text" | "failed") {
    super(reason);
    this.name = "PageFetchError";
  }
}

export type PageFetchDeps = { fetch?: typeof fetch; lookup?: (host: string) => Promise<{ address: string }[]> };

async function assertPublicHttps(url: URL, lookup: NonNullable<PageFetchDeps["lookup"]>) {
  if (url.protocol !== "https:") throw new PageFetchError("not_https");
  if (url.username || url.password) throw new PageFetchError("blocked_address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new PageFetchError("blocked_address");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host).catch(() => []);
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw new PageFetchError("blocked_address");
}

/**
 * Fetches a public web page found by search and returns its readable text. Only https to public
 * addresses, each redirect checked again, 1 MB and 8 s limits. The text is untrusted data.
 */
export async function fetchPageText(rawUrl: string, deps: PageFetchDeps = {}): Promise<{ url: string; title: string; text: string }> {
  const doFetch = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? ((host: string) => dnsLookup(host, { all: true }));
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new PageFetchError("failed");
  }
  for (let hop = 0; ; hop++) {
    await assertPublicHttps(url, lookup);
    const response = await doFetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      headers: { Accept: "text/html,text/plain;q=0.9", "User-Agent": "ULTRON personal assistant" },
    }).catch(() => {
      throw new PageFetchError("failed");
    });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next || hop >= MAX_REDIRECTS) throw new PageFetchError("failed");
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new PageFetchError("failed");
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type && !type.includes("text/html") && !type.includes("text/plain") && !type.includes("xhtml")) throw new PageFetchError("not_text");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > PAGE_MAX_BYTES) throw new PageFetchError("too_large");
    const raw = await readCapped(response.body);
    return { url: url.toString(), title: titleOf(raw), text: type.includes("text/plain") ? raw : htmlToText(raw) };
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
    if (size > PAGE_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new PageFetchError("too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z#0-9]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

function titleOf(html: string): string {
  return decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "").slice(0, 200);
}

/** Readable text from HTML: scripts, styles and markup dropped, whitespace collapsed. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
