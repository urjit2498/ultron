import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // UI components run in the browser: they must never reach server modules,
    // which hold secrets, the database and vendor SDKs.
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@/server/*", "**/server/*"], message: "Client components must not import server modules." },
            { group: ["@google/genai", "@neondatabase/serverless", "drizzle-orm", "drizzle-orm/*"], message: "Vendor SDKs belong in src/server." },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "drizzle/**", "next-env.d.ts"]),
]);
