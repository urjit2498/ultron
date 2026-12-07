import { describe, expect, it } from "vitest";
import { isAllowedAccount } from "./allowlist";

describe("isAllowedAccount", () => {
  const owner = "owner@example.com";

  it("allows the allowlisted, verified account", () => {
    expect(isAllowedAccount(owner, true, owner)).toBe(true);
  });

  it("ignores case and surrounding whitespace", () => {
    expect(isAllowedAccount(" Owner@Example.com ", true, "owner@EXAMPLE.com")).toBe(true);
  });

  it("rejects any other account", () => {
    expect(isAllowedAccount("someone@example.com", true, owner)).toBe(false);
    expect(isAllowedAccount("owner@example.com.evil.test", true, owner)).toBe(false);
  });

  it("rejects unverified emails", () => {
    expect(isAllowedAccount(owner, false, owner)).toBe(false);
    expect(isAllowedAccount(owner, undefined, owner)).toBe(false);
  });

  it("rejects everyone when no allowlist is configured", () => {
    expect(isAllowedAccount(owner, true, undefined)).toBe(false);
    expect(isAllowedAccount(owner, true, "")).toBe(false);
  });

  it("rejects missing emails", () => {
    expect(isAllowedAccount(undefined, true, owner)).toBe(false);
    expect(isAllowedAccount("", true, "")).toBe(false);
  });
});
