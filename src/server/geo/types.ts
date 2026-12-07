export type LatLng = { latitude: number; longitude: number };

export type Place = LatLng & { name: string; address: string | null };

export type Route = {
  distanceMeters: number;
  durationSeconds: number;
  /** Whether the duration reflects live traffic. */
  trafficAware: boolean;
};

/** Geocoding and driving routes. Implementations: Google Maps Platform (preferred) and OpenStreetMap (no key). */
export interface GeoProvider {
  readonly id: "google" | "openstreetmap";
  /** Finds a place by name, biased towards `near` when given. */
  findPlace(query: string, near?: LatLng): Promise<Place | null>;
  /** A short human label for a point (neighbourhood, city). */
  describe(point: LatLng): Promise<string | null>;
  route(origin: LatLng, destination: LatLng): Promise<Route | null>;
}

export class GeoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GeoError";
  }
}

/** Great-circle distance in metres; used to sanity-check geocoder results. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
