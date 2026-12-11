/**
 * Which Postgres driver a DATABASE_URL needs. Neon's serverless driver speaks Neon's HTTP protocol, so
 * it only works against Neon; any other Postgres (local Docker, a home server) uses the standard
 * TCP driver. Same schema and migrations either way.
 */
export function driverFor(url: string): "neon-http" | "postgres" {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "neon.tech" || host.endsWith(".neon.tech") || host.endsWith(".neon.build") ? "neon-http" : "postgres";
  } catch {
    return "postgres";
  }
}
