import { describe, expect, it } from "vitest";
import { levelFromTimeDomain, smoothLevel } from "./level";
import { SentenceChunker, clean } from "./sentences";

describe("SentenceChunker", () => {
  it("emits complete sentences as text streams in, and the rest on flush", () => {
    const c = new SentenceChunker();
    expect(c.push("It is half past eight in the mor")).toEqual([]);
    expect(c.push("ning. You have two meetings today. The fi")).toEqual(["It is half past eight in the morning.", "You have two meetings today."]);
    expect(c.flush()).toEqual(["The fi"]);
    expect(c.flush()).toEqual([]);
  });

  it("merges very short sentences instead of speaking fragments", () => {
    const c = new SentenceChunker();
    expect(c.push("Sure. Hi. ")).toEqual([]);
    expect(c.push("Here is the long part of the answer. ")).toEqual(["Sure. Hi. Here is the long part of the answer."]);
  });

  it("does not split on decimals or times", () => {
    const c = new SentenceChunker();
    expect(c.push("The price rose to 3.5 percent at 10.30 today")).toEqual([]);
    expect(c.flush()).toEqual(["The price rose to 3.5 percent at 10.30 today"]);
  });

  it("breaks run-on text at a word boundary", () => {
    const c = new SentenceChunker();
    const chunks = c.push(`${"word ".repeat(120)}`);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0]!.length).toBeLessThanOrEqual(400);
    expect(chunks[0]!.endsWith("word")).toBe(true);
  });

  it("strips markdown that would be read aloud", () => {
    expect(clean("**Bold** and `code`, see [the docs](https://x.test).\n- item")).toBe("Bold and code, see the docs. item");
    expect(clean("```js\nconst x = 1\n``` done")).toBe("done");
  });
});

describe("audio level", () => {
  it("is zero for silence and rises with amplitude, capped at 1", () => {
    expect(levelFromTimeDomain(new Uint8Array(512).fill(128))).toBe(0);
    const quiet = levelFromTimeDomain(Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 132 : 124)));
    const loud = levelFromTimeDomain(Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 255 : 0)));
    expect(quiet).toBeGreaterThan(0);
    expect(loud).toBeGreaterThan(quiet);
    expect(loud).toBeLessThanOrEqual(1);
    expect(levelFromTimeDomain(new Uint8Array())).toBe(0);
  });

  it("attacks fast and releases slowly", () => {
    const up = smoothLevel(0, 1);
    const down = smoothLevel(1, 0);
    expect(up).toBeGreaterThan(0.5);
    expect(down).toBeGreaterThan(0.8);
  });
});
