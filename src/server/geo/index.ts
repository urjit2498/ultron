import "server-only";
import { createGoogleMapsProvider } from "./google";
import { createOpenStreetMapProvider } from "./openstreetmap";
import type { GeoProvider } from "./types";

let provider: GeoProvider | undefined;

/** Google Maps when GOOGLE_MAPS_API_KEY is set (traffic-aware), otherwise OpenStreetMap. */
export function getGeoProvider(): GeoProvider {
  provider ??= process.env.GOOGLE_MAPS_API_KEY ? createGoogleMapsProvider(process.env.GOOGLE_MAPS_API_KEY) : createOpenStreetMapProvider();
  return provider;
}

export type { GeoProvider, LatLng, Place, Route } from "./types";
