// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ORB_LABELS, Orb, type OrbState } from "./Orb";

const STATES = Object.keys(ORB_LABELS) as OrbState[];

describe("Orb", () => {
  afterEach(cleanup);

  it("has all six assistant states", () => {
    expect(STATES).toEqual(["idle", "listening", "thinking", "speaking", "awaiting-approval", "error"]);
  });

  it.each(STATES)("renders the %s state with an accessible label", (state) => {
    render(<Orb state={state} showLabel />);
    const orb = screen.getByRole("img", { name: `ULTRON: ${ORB_LABELS[state]}` });
    expect(orb.getAttribute("data-state")).toBe(state);
    expect(screen.getByText(ORB_LABELS[state])).toBeTruthy();
  });

  it("hides the text label unless asked", () => {
    render(<Orb state="idle" />);
    expect(screen.queryByText(ORB_LABELS.idle)).toBeNull();
  });
});
