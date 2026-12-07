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

  it("follows live audio only while listening or speaking", () => {
    const { rerender } = render(<Orb state="listening" />);
    expect(screen.getByRole("img").hasAttribute("data-reactive")).toBe(true);
    rerender(<Orb state="speaking" />);
    expect(screen.getByRole("img").hasAttribute("data-reactive")).toBe(true);
    rerender(<Orb state="thinking" />);
    expect(screen.getByRole("img").hasAttribute("data-reactive")).toBe(false);
  });

  it("exposes the element that receives the audio level", () => {
    let el: HTMLDivElement | null = null;
    render(<Orb state="listening" levelRef={(node) => void (el = node)} />);
    expect(el).toBe(screen.getByRole("img"));
  });

  it("hides the text label unless asked", () => {
    render(<Orb state="idle" />);
    expect(screen.queryByText(ORB_LABELS.idle)).toBeNull();
  });
});
