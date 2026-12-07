import type { Skill, SkillMatch } from "./types";

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

// Polite or wake-word lead-ins that shouldn't stop a trigger from matching at the start.
const LEAD_IN = /^(?:(?:hey|hi|ok|okay)\s+)?(?:ultron\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?/;

/**
 * Finds the enabled skill whose trigger phrase the message contains as whole words. The longest
 * matching trigger wins, so "prepare for my next meeting" beats "prepare". Text after the trigger is
 * returned as the skill's input (e.g. a video link).
 */
export function matchSkill(message: string, skills: Skill[]): SkillMatch | null {
  const text = normalise(message).replace(LEAD_IN, "");
  let best: { skill: Skill; trigger: string; index: number } | null = null;
  for (const skill of skills) {
    if (!skill.enabled) continue;
    for (const raw of skill.triggers) {
      const trigger = normalise(raw);
      if (trigger.length < 3) continue;
      const index = ` ${text} `.indexOf(` ${trigger} `);
      if (index < 0) continue;
      if (!best || trigger.length > best.trigger.length) best = { skill, trigger, index };
    }
  }
  if (!best) return null;
  // The input is the original wording after the trigger, so links and casing survive.
  const words = best.trigger.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const found = new RegExp(words.join("[^\\p{L}\\p{M}\\p{N}]+"), "iu").exec(message);
  const after = found ? message.slice(found.index + found[0].length) : "";
  return { skill: best.skill, input: after.replace(/^[\s,:;.\-–—]+/, "").trim() };
}

/** The prompt section while a skill runs. Instructions are the owner's own words. */
export function runningSkillSection(match: SkillMatch, toolNames: string[]): string {
  return `A skill is running: "${match.skill.name}". Follow these steps, written by the owner:
${match.skill.instructions.trim()}

${match.input ? `Input the owner gave: ${match.input}\n\n` : ""}You may only use these tools for this skill: ${toolNames.length ? toolNames.join(", ") : "none"}. Write tools still need the owner's approval. If a step needs a tool you don't have, say so and continue with the rest.`;
}

/** The catalogue the model sees so it can start a skill that fits, via start_skill. */
export function skillCatalogue(skills: Skill[]): string {
  const enabled = skills.filter((s) => s.enabled);
  if (!enabled.length) return "";
  return `Skills the owner has set up (start one with start_skill when the request clearly fits it):
${enabled.map((s) => `- ${s.name}: ${s.description || s.instructions.slice(0, 120)}`).join("\n")}`;
}
