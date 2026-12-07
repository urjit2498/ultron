import { GeoError, type GeoProvider, type LatLng, type Place, type Route } from "./types";

// Free, keyless fallback. Nominatim's usage policy requires an identifying User-Agent and at most
// one request per second; a single owner's questions stay far below that. OSRM durations ignore traffic.
const NOMINATIM = "https://nominatim.openstreetmap.org";
const OSRM = "https://router.project-osrm.org";
const USER_AGENT = "ULTRON personal assistant (single user; https://github.com/urjit2498/ultron)";
const TIMEOUT_MS = 8000;

export function createOpenStreetMapProvider(fetchImpl: typeof fetch = fetch): GeoProvider {
  async function get<T>(url: string): Promise<T> {
    const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT, "Accept-Language": "en" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new GeoError(`OpenStreetMap request failed (${response.status})`, response.status);
    return (await response.json()) as T;
  }

  return {
    id: "openstreetmap",

    async findPlace(query, near) {
      const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
      if (near) {
        // ~50 km box around the owner, as a preference rather than a hard limit.
        const d = 0.45;
        params.set("viewbox", [near.longitude - d, near.latitude + d, near.longitude + d, near.latitude - d].join(","));
      }
      const results = await get<{ lat: string; lon: string; name?: string; display_name: string }[]>(`${NOMINATIM}/search?${params}`);
      const first = results[0];
      if (!first) return null;
      return {
        latitude: Number(first.lat),
        longitude: Number(first.lon),
        name: first.name || first.display_name.split(",")[0] || query,
        address: first.display_name,
      } satisfies Place;
    },

    async describe(point) {
      const params = new URLSearchParams({ lat: String(point.latitude), lon: String(point.longitude), format: "jsonv2", zoom: "14" });
      const result = await get<{ address?: Record<string, string> }>(`${NOMINATIM}/reverse?${params}`);
      const a = result.address ?? {};
      const area = a.suburb ?? a.neighbourhood ?? a.city_district ?? a.town ?? a.village;
      const city = a.city ?? a.town ?? a.state_district ?? a.state;
      return [area, city].filter((v, i, all) => v && all.indexOf(v) === i).join(", ") || null;
    },

    async route(origin: LatLng, destination: LatLng): Promise<Route | null> {
      const coords = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
      const result = await get<{ code: string; routes?: { distance: number; duration: number }[] }>(`${OSRM}/route/v1/driving/${coords}?overview=false`);
      const best = result.routes?.[0];
      if (result.code !== "Ok" || !best) return null;
      return { distanceMeters: best.distance, durationSeconds: best.duration, trafficAware: false };
    },
  };
}
