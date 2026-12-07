import { GeoError, type GeoProvider, type LatLng, type Route } from "./types";

// Google Maps Platform: Places API (New) Text Search, Geocoding API and Routes API (computeRoutes).
// All three must be enabled for the key's project, with billing on.
const TIMEOUT_MS = 8000;

export function createGoogleMapsProvider(apiKey: string, fetchImpl: typeof fetch = fetch): GeoProvider {
  async function post<T>(url: string, fieldMask: string, body: unknown): Promise<T> {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": fieldMask },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new GeoError(`Google Maps request failed (${response.status})`, response.status);
    return (await response.json()) as T;
  }

  return {
    id: "google",

    async findPlace(query, near) {
      const result = await post<{ places?: { displayName?: { text?: string }; formattedAddress?: string; location?: LatLng }[] }>(
        "https://places.googleapis.com/v1/places:searchText",
        "places.displayName,places.formattedAddress,places.location",
        { textQuery: query, maxResultCount: 1, ...(near ? { locationBias: { circle: { center: near, radius: 50000 } } } : {}) },
      );
      const first = result.places?.[0];
      if (!first?.location) return null;
      return { ...first.location, name: first.displayName?.text ?? query, address: first.formattedAddress ?? null };
    },

    async describe(point) {
      const params = new URLSearchParams({ latlng: `${point.latitude},${point.longitude}`, result_type: "sublocality|locality", key: apiKey });
      const response = await fetchImpl(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new GeoError(`Google geocoding failed (${response.status})`, response.status);
      const body = (await response.json()) as { results?: { formatted_address?: string }[] };
      return body.results?.[0]?.formatted_address ?? null;
    },

    async route(origin, destination): Promise<Route | null> {
      const result = await post<{ routes?: { distanceMeters?: number; duration?: string }[] }>(
        "https://routes.googleapis.com/directions/v2:computeRoutes",
        "routes.distanceMeters,routes.duration",
        {
          origin: { location: { latLng: origin } },
          destination: { location: { latLng: destination } },
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_AWARE",
        },
      );
      const best = result.routes?.[0];
      if (!best?.distanceMeters || !best.duration) return null;
      return { distanceMeters: best.distanceMeters, durationSeconds: Number.parseFloat(best.duration), trafficAware: true };
    },
  };
}
