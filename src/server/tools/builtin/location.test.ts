import { describe, expect, it, vi } from "vitest";
import type { GeoProvider } from "@/server/geo/types";
import { createOpenStreetMapProvider } from "@/server/geo/openstreetmap";
import { currentLocationTool, travelTool } from "./location";

const here = { latitude: 23.0734, longitude: 72.6266, accuracyMeters: 30 };
const kalupur = { latitude: 23.0263, longitude: 72.601, name: "Ahmedabad Junction", address: "Station Road, Ahmedabad" };

function fakeGeo(overrides: Partial<GeoProvider> = {}): GeoProvider {
  return {
    id: "openstreetmap",
    findPlace: vi.fn(async () => kalupur),
    describe: vi.fn(async () => "Sardarnagar, Ahmedabad"),
    route: vi.fn(async () => ({ distanceMeters: 10999, durationSeconds: 920, trafficAware: false })),
    ...overrides,
  };
}

describe("get_current_location", () => {
  it("returns the shared location with an area name", async () => {
    const tool = currentLocationTool(fakeGeo());
    expect(await tool.run({}, { location: here })).toEqual({ latitude: 23.0734, longitude: 72.6266, accuracyMeters: 30, area: "Sardarnagar, Ahmedabad" });
  });

  it("explains how to enable location when it isn't shared", async () => {
    expect(await currentLocationTool(fakeGeo()).run({}, {})).toMatchObject({ error: "location_unavailable" });
  });

  it("is a read tool", () => {
    expect(currentLocationTool(fakeGeo()).risk).toBe("read");
  });
});

describe("get_travel_info", () => {
  it("routes from the owner's location to a named place", async () => {
    const geo = fakeGeo();
    const result = await travelTool(geo).run({ destination: "Kalupur Railway Station" }, { location: here });
    expect(geo.findPlace).toHaveBeenCalledWith("Kalupur Railway Station", { latitude: 23.0734, longitude: 72.6266 });
    expect(result).toMatchObject({ from: "your current location", to: "Ahmedabad Junction", roadDistanceKm: 11, drivingMinutes: 15, trafficAware: false });
  });

  it("can start from another named place without the owner's location", async () => {
    const geo = fakeGeo({ findPlace: vi.fn(async (q: string) => (q === "Airport" ? { ...kalupur, name: "Airport" } : kalupur)) });
    expect(await travelTool(geo).run({ destination: "Kalupur", origin: "Airport" }, {})).toMatchObject({ from: "Airport" });
  });

  it("reports missing location, unknown places and missing routes", async () => {
    expect(await travelTool(fakeGeo()).run({ destination: "Kalupur" }, {})).toMatchObject({ error: "location_unavailable" });
    expect(await travelTool(fakeGeo({ findPlace: async () => null })).run({ destination: "Nowhere" }, { location: here })).toMatchObject({ error: "destination_not_found" });
    expect(await travelTool(fakeGeo({ route: async () => null })).run({ destination: "Kalupur" }, { location: here })).toMatchObject({ error: "no_route" });
  });
});

describe("OpenStreetMap provider", () => {
  it("biases search near the owner and sends an identifying user agent", async () => {
    const fetch = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => Response.json([{ lat: "23.02", lon: "72.60", name: "Ahmedabad Junction", display_name: "Ahmedabad Junction, Ahmedabad" }]));
    const place = await createOpenStreetMapProvider(fetch as typeof globalThis.fetch).findPlace("Kalupur Railway Station", { latitude: 23, longitude: 72.6 });
    expect(place).toMatchObject({ name: "Ahmedabad Junction", latitude: 23.02 });
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toContain("viewbox=");
    expect((init!.headers as Record<string, string>)["User-Agent"]).toMatch(/ULTRON/);
  });

  it("parses an OSRM route", async () => {
    const fetch = vi.fn(async () => Response.json({ code: "Ok", routes: [{ distance: 10999.3, duration: 920.2 }] }));
    const route = await createOpenStreetMapProvider(fetch as typeof globalThis.fetch).route({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 });
    expect(route).toEqual({ distanceMeters: 10999.3, durationSeconds: 920.2, trafficAware: false });
  });
});
