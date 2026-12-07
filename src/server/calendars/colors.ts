/** Distinct colours for calendars on a dark background; ULTRON red first. */
export const CALENDAR_COLORS = ["#e5243b", "#4fb3e8", "#3ccf91", "#e8b04b", "#b38cff", "#ff8a65", "#7dd3c0", "#f472b6"] as const;

export function pickColor(index: number): string {
  return CALENDAR_COLORS[index % CALENDAR_COLORS.length]!;
}
