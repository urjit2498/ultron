// Quick commands on the dashboard reach the assistant through one window event, so panels can live
// anywhere on the page without sharing React state.

export const COMMAND_EVENT = "ultron:command";

export type Command =
  /** Start (or end) a hands-free voice session. */
  | { kind: "voice" }
  /** Ask ULTRON something right away (spoken back when voice is available). */
  | { kind: "ask"; text: string }
  /** Open the keyboard with text ready to finish, e.g. "Remember that ". */
  | { kind: "compose"; text: string };

export function sendCommand(command: Command) {
  window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: command }));
}
