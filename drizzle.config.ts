import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    // Only read by `db:migrate`; `db:generate` works without a database.
    url: process.env.DATABASE_URL ?? "",
  },
});
