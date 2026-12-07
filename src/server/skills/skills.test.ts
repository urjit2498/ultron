import { describe, expect, it } from "vitest";
import { matchSkill, runningSkillSection, skillCatalogue } from "./match";
import { STARTER_SKILLS } from "./starters";
import type { Skill } from "./types";
import { skillPatchSchema, skillSchema } from "./validate";

const skill = (s: Partial<Skill>): Skill => ({
  id: s.name ?? "x",
  name: "Skill",
  description: "",
  instructions: "Do the thing carefully.",
  triggers: [],
  allowedTools: [],
  enabled: true,
  lastRunAt: null,
  ...s,
});

const prep = skill({ name: "Prepare for my next meeting", triggers: ["prepare for my next meeting", "next meeting prep"] });
const video = skill({ name: "Summarise this video", triggers: ["summarise this video"] });
const short = skill({ name: "Prepare", triggers: ["prepare"] });

describe("matchSkill", () => {
  it("matches a trigger anywhere, ignoring case, punctuation and a wake word", () => {
    expect(matchSkill("Hey ULTRON, prepare for my next meeting!", [prep])?.skill.name).toBe(prep.name);
    expect(matchSkill("can you do next meeting prep", [prep])?.skill.name).toBe(prep.name);
  });

  it("prefers the longest trigger", () => {
    expect(matchSkill("prepare for my next meeting", [short, prep])?.skill.name).toBe(prep.name);
  });

  it("only matches whole words and enabled skills", () => {
    expect(matchSkill("I am unprepared", [short])).toBeNull();
    expect(matchSkill("prepare for my next meeting", [{ ...prep, enabled: false }])).toBeNull();
    expect(matchSkill("what's the weather", [prep, video])).toBeNull();
  });

  it("passes what follows the trigger as input, keeping links intact", () => {
    expect(matchSkill("Summarise this video: https://youtu.be/jNQXAC9IVRw", [video])).toMatchObject({ input: "https://youtu.be/jNQXAC9IVRw" });
    expect(matchSkill("prepare for my next meeting", [prep])?.input).toBe("");
  });
});

describe("prompt sections", () => {
  it("states the running skill, its input and its only tools", () => {
    const text = runningSkillSection({ skill: video, input: "https://youtu.be/x" }, ["youtube_summarize"]);
    expect(text).toContain('"Summarise this video"');
    expect(text).toContain("Input the owner gave: https://youtu.be/x");
    expect(text).toContain("only use these tools for this skill: youtube_summarize");
    expect(text).toMatch(/still need the owner's approval/);
  });

  it("lists only enabled skills in the catalogue", () => {
    expect(skillCatalogue([prep, { ...video, enabled: false }])).toContain(prep.name);
    expect(skillCatalogue([prep, { ...video, enabled: false }])).not.toContain(video.name);
    expect(skillCatalogue([])).toBe("");
  });
});

describe("validation", () => {
  const tools = ["calendar_list_events", "web_search", "start_skill"];

  it("accepts a good skill, normalising triggers", () => {
    const parsed = skillSchema(tools).parse({ name: "Prep", instructions: "Find the next meeting.", triggers: ["Prep Me", "prep me"], allowedTools: ["web_search"] });
    expect(parsed).toMatchObject({ triggers: ["prep me"], enabled: true, description: "" });
  });

  it("refuses unknown tools and never allows start_skill", () => {
    expect(skillSchema(tools).safeParse({ name: "X1", instructions: "Do it properly.", triggers: [], allowedTools: ["delete_everything"] }).success).toBe(false);
    expect(skillSchema(tools).safeParse({ name: "X1", instructions: "Do it properly.", triggers: [], allowedTools: ["start_skill"] }).success).toBe(false);
  });

  it("edits never reset fields that weren't sent", () => {
    expect(skillPatchSchema(tools).parse({ enabled: false })).toEqual({ enabled: false });
  });

  it("starter skills only use tools that exist", () => {
    const real = ["create_briefing", "calendar_list_events", "get_current_datetime", "recall_memories", "web_search", "youtube_summarize", "youtube_save"];
    for (const s of STARTER_SKILLS) {
      expect(skillSchema(real).safeParse({ ...s, triggers: [...s.triggers], allowedTools: [...s.allowedTools] }).success).toBe(true);
    }
  });
});
