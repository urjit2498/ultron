import { z } from "zod";
import type { GeoProvider, LatLng } from "@/server/geo/types";
import type { Tool, ToolContext } from "../registry";

const NO_LOCATION = {
  error: "location_unavailable",
  hint: "The owner hasn't shared their location for this turn. Ask them to allow location for ULTRON in the browser (the location prompt on Home), then ask again.",
};

function here(context: ToolContext): LatLng | null {
  return context.location ? { latitude: context.location.latitude, longitude: context.location.longitude } : null;
}

export function currentLocationTool(geo: GeoProvider): Tool<Record<string, never>> {
  return {
    name: "get_current_location",
    description: "Returns the owner's current device location (coordinates and area name) for this turn, if they shared it.",
    risk: "read",
    parameters: { type: "object", properties: {} },
    schema: z.object({}).strict() as z.ZodType<Record<string, never>>,
    describe: () => "Read your current location",
    async run(_args, context) {
      const point = here(context);
      if (!point) return NO_LOCATION;
      const area = await geo.describe(point).catch(() => null);
      return { ...point, accuracyMeters: context.location?.accuracyMeters ?? null, area };
    },
  };
}

const travelSchema = z.object({
  destination: z.string().trim().min(2).max(200),
  origin: z.string().trim().min(2).max(200).optional(),
});

/** Road distance and driving time to a named place, from the owner's location or another named place. */
export function travelTool(geo: GeoProvider): Tool<z.infer<typeof travelSchema>> {
  return {
    name: "get_travel_info",
    description:
      "Road distance and driving time to a place by name (e.g. 'Kalupur Railway Station'). Origin defaults to the owner's current location; pass `origin` to start somewhere else.",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Place name or address" },
        origin: { type: "string", description: "Optional starting place; omit to use the owner's current location" },
      },
      required: ["destination"],
    },
    schema: travelSchema,
    describe: ({ destination, origin }) => `Check the route to ${destination}${origin ? ` from ${origin}` : ""}`,
    async run({ destination, origin }, context) {
      const current = here(context);
      let start: LatLng | null = current;
      let startName = "your current location";
      if (origin) {
        const place = await geo.findPlace(origin, current ?? undefined);
        if (!place) return { error: "origin_not_found", origin };
        start = place;
        startName = place.name;
      }
      if (!start) return NO_LOCATION;

      const target = await geo.findPlace(destination, start);
      if (!target) return { error: "destination_not_found", destination };
      const route = await geo.route(start, target);
      if (!route) return { error: "no_route", destination: target.name };

      return {
        from: startName,
        to: target.name,
        toAddress: target.address,
        roadDistanceKm: Math.round(route.distanceMeters / 100) / 10,
        drivingMinutes: Math.max(1, Math.round(route.durationSeconds / 60)),
        trafficAware: route.trafficAware,
        source: geo.id === "google" ? "Google Maps" : "OpenStreetMap (no live traffic)",
      };
    },
  };
}
