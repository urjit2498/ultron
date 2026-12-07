export type Skill = {
  id: string;
  name: string;
  description: string;
  /** Owner-written steps ULTRON follows while the skill runs. */
  instructions: string;
  /** Phrases that start the skill when the owner says or types them. */
  triggers: string[];
  /** The only tools the skill may use; the normal risk policy still applies to each. */
  allowedTools: string[];
  enabled: boolean;
  lastRunAt: Date | null;
};

/** What the brain needs from skills. */
export type SkillSource = {
  list(): Promise<Skill[]>;
  markRun(id: string): Promise<void>;
};

/** A matched skill plus whatever the owner said after the trigger (its optional input). */
export type SkillMatch = { skill: Skill; input: string };
