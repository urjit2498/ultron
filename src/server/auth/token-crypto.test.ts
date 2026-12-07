import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken } from "./token-crypto";

describe("token encryption", () => {
  const key = randomBytes(32).toString("base64");

  it("round-trips and never stores plaintext", () => {
    const token = JSON.stringify({ refresh_token: "1//secret-refresh" });
    const sealed = encryptToken(token, key);
    expect(sealed).not.toContain("secret-refresh");
    expect(decryptToken(sealed, key)).toBe(token);
  });

  it("uses a fresh IV each time", () => {
    expect(encryptToken("same", key)).not.toBe(encryptToken("same", key));
  });

  it("fails with the wrong key or tampered data", () => {
    const sealed = encryptToken("value", key);
    expect(() => decryptToken(sealed, randomBytes(32).toString("base64"))).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptToken(parts.join("."), key)).toThrow();
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => encryptToken("value", Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
  });
});
