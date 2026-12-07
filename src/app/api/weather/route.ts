import { z } from "zod";
import { getGeoProvider } from "@/server/geo";
import { describeWeather } from "@/lib/weather";
import { guard } from "@/server/http/guard";

export const runtime = "nodejs";

const query = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

/**
 * Current weather for the owner's location (Open-Meteo, no key). The coordinates are used for this
 * lookup only and never stored.
 */
export async function GET(request: Request) {
  const denied = await guard(request, "weather");
  if (denied) return denied;
  const params = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!params.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { lat, lon } = params.data;

  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    current: "temperature_2m,apparent_temperature,weather_code,is_day",
    timezone: "auto",
  }).toString();

  const [weather, area] = await Promise.all([
    fetch(url, { signal: AbortSignal.timeout(6000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ current?: { temperature_2m?: number; apparent_temperature?: number; weather_code?: number } }>) : null))
      .catch(() => null),
    getGeoProvider()
      .describe({ latitude: lat, longitude: lon })
      .catch(() => null),
  ]);
  const current = weather?.current;
  if (!current || typeof current.temperature_2m !== "number") return Response.json({ error: "Weather unavailable" }, { status: 502 });

  return Response.json(
    {
      tempC: Math.round(current.temperature_2m),
      feelsC: typeof current.apparent_temperature === "number" ? Math.round(current.apparent_temperature) : null,
      summary: describeWeather(current.weather_code ?? -1),
      area,
    },
    { headers: { "Cache-Control": "private, max-age=600" } },
  );
}
