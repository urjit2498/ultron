import { z } from "zod";
import type { Tool } from "../registry";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const schema = z.object({
  timeZone: z.string().refine(isValidTimeZone, "Unknown IANA time zone").optional(),
});

type Args = z.infer<typeof schema>;

export function currentDateTimeTool(now: () => Date = () => new Date()): Tool<Args> {
  return {
    name: "get_current_datetime",
    description: "Returns the current date and time. Pass an IANA time zone (e.g. Asia/Kolkata) to get local time; defaults to UTC.",
    risk: "read",
    parameters: {
      type: "object",
      properties: { timeZone: { type: "string", description: "IANA time zone name" } },
    },
    schema,
    describe: ({ timeZone }) => `Read the current time (${timeZone ?? "UTC"})`,
    async run({ timeZone }) {
      const date = now();
      const zone = timeZone ?? "UTC";
      return {
        iso: date.toISOString(),
        timeZone: zone,
        local: new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "long", timeZone: zone }).format(date),
      };
    },
  };
}
