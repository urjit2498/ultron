import "server-only";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { driverFor } from "./driver";
import * as schema from "./schema";

/**
 * Both drivers expose the same Drizzle query builder. The app uses only that (no transactions, and
 * `execute` only for a health check), so one type covers both.
 */
export type Db = NeonHttpDatabase<typeof schema>;

let db: Db | undefined;

// Reads DATABASE_URL on its own (full env validation happens at start-up), so a
// missing unrelated variable never masks whether the database itself is reachable.
export function getDb(): Db {
  if (db) return db;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  db =
    driverFor(url) === "neon-http"
      ? drizzleNeon({ client: neon(url), schema })
      : (drizzlePostgres({ client: postgres(url, { max: 5, idle_timeout: 30, connect_timeout: 10 }), schema }) as unknown as Db);
  return db;
}
