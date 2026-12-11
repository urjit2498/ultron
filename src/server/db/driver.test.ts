import { describe, expect, it } from "vitest";
import { driverFor } from "./driver";

describe("driverFor", () => {
  it("uses Neon's HTTP driver only for Neon hosts", () => {
    expect(driverFor("postgresql://u:p@ep-cool-name-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require")).toBe("neon-http");
    expect(driverFor("postgres://ultron:pw@127.0.0.1:5432/ultron")).toBe("postgres");
    expect(driverFor("postgres://u@db.not-neon.tech.example.com/x")).toBe("postgres");
    expect(driverFor("not a url")).toBe("postgres");
  });
});
