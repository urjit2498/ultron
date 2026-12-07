import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { redact } from "@/server/observability/log";
import { createRateLimiter } from "./rate-limit";
import { safeReturnPath, sameOrigin } from "./request";

describe("rate limiter", () => {
  it("allows up to the limit within the window, then reports when to retry", () => {
    let t = 0;
    const limiter = createRateLimiter(() => t);
    const rule = { limit: 3, windowMs: 1000 };
    expect([1, 2, 3].map(() => limiter.check("chat", rule).allowed)).toEqual([true, true, true]);
    expect(limiter.check("chat", rule)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    t = 1001;
    expect(limiter.check("chat", rule).allowed).toBe(true);
  });

  it("keeps routes separate", () => {
    const limiter = createRateLimiter(() => 0);
    limiter.check("a", { limit: 1, windowMs: 1000 });
    expect(limiter.check("a", { limit: 1, windowMs: 1000 }).allowed).toBe(false);
    expect(limiter.check("b", { limit: 1, windowMs: 1000 }).allowed).toBe(true);
  });
});

describe("request checks", () => {
  const req = (origin?: string, host = "localhost:3000") => new Request("http://internal:8080/api/chat", { method: "POST", headers: { host, ...(origin ? { origin } : {}) } });

  it("accepts same-origin and origin-less requests, refuses others", () => {
    expect(sameOrigin(req("http://localhost:3000"))).toBe(true);
    expect(sameOrigin(req())).toBe(true);
    expect(sameOrigin(req("https://evil.test"))).toBe(false);
    expect(sameOrigin(req("http://localhost:3001"))).toBe(false);
    expect(sameOrigin(req("null"))).toBe(false);
    // Behind a proxy the internal URL differs; the forwarded host is what the browser used.
    const proxied = new Request("http://internal:8080/api/chat", { method: "POST", headers: { origin: "https://ultron.example", "x-forwarded-host": "ultron.example" } });
    expect(sameOrigin(proxied)).toBe(true);
  });

  it("only allows same-site return paths", () => {
    expect(safeReturnPath("/meetings", "/x")).toBe("/meetings");
    expect(safeReturnPath("//evil.test/phish", "/x")).toBe("/x");
    expect(safeReturnPath("/\\evil.test", "/x")).toBe("/x");
    expect(safeReturnPath("https://evil.test", "/x")).toBe("/x");
    expect(safeReturnPath(null, "/x")).toBe("/x");
  });
});

describe("log redaction", () => {
  it("removes keys, tokens and connection strings", () => {
    const text = [
      "elevenlabs sk_be63dce827d43742ea81fa441059968a21a9b7d1",
      "google AIzaSyA1234567890abcdefghijklmnopqrstu",
      "studio AQ.Ab8RN6LFCuG55vPOY2vBm_sSbxaMDFVed8UJ",
      "secret GOCSPX-3bFT6FcBD5wVTRUPSGm7",
      "db postgresql://user:npg_secret123@host/db?sslmode=require",
      "auth Bearer abcdefghijklmnop1234567890",
    ].join(" ");
    const out = redact(text);
    for (const leak of ["sk_be63", "AIzaSy", "AQ.Ab8", "GOCSPX-3b", "npg_secret", "abcdefghijklmnop1234567890"]) expect(out).not.toContain(leak);
    expect(out).toContain("elevenlabs [redacted]");
  });

  it("leaves ordinary text alone", () => {
    expect(redact("Kalupur Railway Station is 11 km away")).toBe("Kalupur Railway Station is 11 km away");
  });
});

describe("API route inventory", () => {
  const root = join(process.cwd(), "src/app/api");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "route.ts") files.push(full);
    }
  };
  walk(root);

  // Routes that authenticate some other way, and how.
  const EXCEPTIONS: Record<string, RegExp> = {
    "auth/[...nextauth]/route.ts": /handlers/, // Auth.js itself
    "jobs/[job]/route.ts": /authorized\(request\)/, // CRON_SECRET bearer
    "connect/google/start/route.ts": /getOwner\(\)/, // browser redirects, owner checked
    "connect/google/callback/route.ts": /getOwner\(\)/,
  };

  it("finds the routes", () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
  });

  it.each(files.map((f) => relative(root, f).replaceAll("\\", "/")))("%s is protected", (route) => {
    const source = readFileSync(join(root, route), "utf8");
    const rule = EXCEPTIONS[route];
    if (rule) expect(source).toMatch(rule);
    else {
      // Every handler must call guard() before doing anything else.
      const handlers = source.match(/export async function (GET|POST|PUT|PATCH|DELETE)/g) ?? [];
      expect(handlers.length).toBeGreaterThan(0);
      expect((source.match(/await guard\(request, "/g) ?? []).length).toBe(handlers.length);
    }
  });
});
