import { describe, expect, it, vi } from "vitest";
import { fetchIcs, isPrivateAddress } from "./fetch-ics";

const CAL = "BEGIN:VCALENDAR\r\nEND:VCALENDAR";
const publicDns = async () => [{ address: "142.250.1.1" }];

describe("iCal link fetching", () => {
  it("recognises private, loopback and link-local addresses", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(a)).toBe(true);
    for (const a of ["142.250.1.1", "8.8.8.8", "2607:f8b0::1"]) expect(isPrivateAddress(a)).toBe(false);
  });

  it("fetches a public https calendar, accepting webcal links", async () => {
    const fetch = vi.fn(async () => new Response(CAL, { status: 200 }));
    expect(await fetchIcs("webcal://calendar.example.com/x.ics", { fetch: fetch as typeof globalThis.fetch, lookup: publicDns })).toBe(CAL);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe("https://calendar.example.com/x.ics");
  });

  it("refuses http, localhost, private hosts and hosts that resolve to private addresses", async () => {
    const fetch = vi.fn(async () => new Response(CAL));
    const deps = { fetch: fetch as typeof globalThis.fetch, lookup: async () => [{ address: "10.0.0.5" }] };
    for (const url of ["http://example.com/a.ics", "https://localhost/a.ics", "https://127.0.0.1/a.ics", "https://[::1]/a.ics", "https://internal.example.com/a.ics"])
      await expect(fetchIcs(url, deps)).rejects.toMatchObject({ reason: "blocked_address" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks every redirect hop", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://metadata.internal/latest" } }));
    const lookup = vi.fn(async (host: string) => [{ address: host === "metadata.internal" ? "169.254.169.254" : "142.250.1.1" }]);
    await expect(fetchIcs("https://calendar.example.com/a.ics", { fetch: fetch as typeof globalThis.fetch, lookup })).rejects.toMatchObject({ reason: "blocked_address" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports expired links and non-calendars", async () => {
    const gone = vi.fn(async () => new Response("", { status: 404 }));
    await expect(fetchIcs("https://c.example.com/a.ics", { fetch: gone as typeof globalThis.fetch, lookup: publicDns })).rejects.toMatchObject({ reason: "link_expired" });
    const html = vi.fn(async () => new Response("<html>login</html>"));
    await expect(fetchIcs("https://c.example.com/a.ics", { fetch: html as typeof globalThis.fetch, lookup: publicDns })).rejects.toMatchObject({ reason: "not_a_calendar" });
  });

  it("stops reading calendars over 5 MB", async () => {
    const big = new Uint8Array(1024 * 1024).fill(65);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 8) controller.enqueue(big);
        else controller.close();
      },
    });
    const fetch = vi.fn(async () => new Response(body));
    await expect(fetchIcs("https://c.example.com/a.ics", { fetch: fetch as typeof globalThis.fetch, lookup: publicDns })).rejects.toMatchObject({ reason: "too_large" });
  });
});
