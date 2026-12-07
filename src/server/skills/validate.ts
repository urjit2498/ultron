import { z } from "zod";

/** Tools a skill can never be given: starting skills from skills would let one widen another. */
const NEVER = new Set(["start_skill"]);

function fields(availableTools: string[]) {
  const known = new Set(availableTools.filter((t) => !NEVER.has(t)));
  return {
    name: z.string().trim().min(2, "Give the skill a name").max(60),
    description: z.string().trim().max(200),
    instructions: z.string().trim().min(10, "Write at least a sentence of instructions").max(4000),
    triggers: z
      .array(z.string().trim().min(3, "Each trigger needs at least 3 characters").max(60))
      .max(6, "Up to 6 trigger phrases")
      .transform((list) => [...new Set(list.map((t) => t.toLowerCase()))]),
    allowedTools: z
      .array(z.string())
      .max(20)
      .refine((list) => list.every((t) => known.has(t)), "Unknown tool")
      .transform((list) => [...new Set(list)]),
    enabled: z.boolean(),
  };
}

/** For creating a skill: everything required except description and enabled. */
export function skillSchema(availableTools: string[]) {
  const f = fields(availableTools);
  return z.object({ ...f, description: f.description.default(""), enabled: f.enabled.default(true) });
}

/** For editing: any subset of fields, with no defaults (so an edit never resets anything). */
export function skillPatchSchema(availableTools: string[]) {
  return z.object(fields(availableTools)).partial();
}
