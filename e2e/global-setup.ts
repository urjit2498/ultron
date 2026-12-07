import { mkdirSync, writeFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import { E2E_ENV, E2E_PORT } from "../playwright.config";

/** Writes a signed-in browser state for the allowlisted test owner, using the throwaway test secret. */
export default async function globalSetup() {
  const token = await encode({
    secret: E2E_ENV.AUTH_SECRET,
    salt: "authjs.session-token",
    token: { email: E2E_ENV.ALLOWED_GOOGLE_ACCOUNT, name: "Test Owner", sub: "e2e" },
  });
  mkdirSync("e2e/.auth", { recursive: true });
  writeFileSync(
    "e2e/.auth/owner.json",
    JSON.stringify({
      cookies: [{ name: "authjs.session-token", value: token, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
      origins: [],
    }),
  );
  void E2E_PORT;
}
