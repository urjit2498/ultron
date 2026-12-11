// Applies ./drizzle migrations. Neon URLs use Neon's HTTP driver (the same transport the app uses;
// drizzle-kit's websocket client is unreliable from some networks). Any other Postgres, such as the
// local Docker one from docker-compose.local.yml, uses the standard driver.
// Usage: node --env-file=.env.local scripts/migrate.mjs

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Run with --env-file=.env.local or export it.");
  process.exit(1);
}

const host = (() => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
})();
const isNeon = host === "neon.tech" || host.endsWith(".neon.tech") || host.endsWith(".neon.build");

if (isNeon) {
  const { neon } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-http");
  const { migrate } = await import("drizzle-orm/neon-http/migrator");
  await migrate(drizzle({ client: neon(url) }), { migrationsFolder: "./drizzle" });
} else {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const client = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => undefined });
  // A fresh Docker database may still be starting: retry for about 30 seconds.
  for (let attempt = 1; ; attempt++) {
    try {
      await client`select 1`;
      break;
    } catch (error) {
      if (attempt >= 10) {
        console.error(`Could not reach Postgres at ${host || "the configured host"}: ${error instanceof Error ? error.message : error}`);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  try {
    await migrate(drizzle({ client }), { migrationsFolder: "./drizzle" });
  } catch (error) {
    if (/extension "vector"/i.test(String(error?.message ?? error)))
      console.error('The pgvector extension is missing. Use the "pgvector/pgvector:pg17" Docker image (see docker-compose.local.yml).');
    throw error;
  } finally {
    await client.end();
  }
}
console.log("Migrations applied.");
