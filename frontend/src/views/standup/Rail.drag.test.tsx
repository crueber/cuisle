// Dragging people in the speaker rail (ux-spec §2.2): a press that moves a few pixels becomes a drag and onReorder gets the
// new order of the draggable people; the people it passes slide aside; a short press still selects; Esc cancels; Whole
// board and Unassigned don't drag.
import { act, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeakerView } from "../../api/types";
import { Rail } from "./Rail";
import type { RailProps } from "./props";

const sp = (id: string, name: string, over: Partial<SpeakerView> = {}): SpeakerView => ({
  id, name, first: name.split(" ")[0]!, initials: name.slice(0, 2).toUpperCase(), unassigned: false, included: true,
  active: 1, done: 0, lanes: [], shown: 1, handedOff: 0, ...over,
});
const UN = sp("unassigned", "Unassigned", { unassigned: true });
const PEOPLE = [sp("a", "Ada Byron"), sp("b", "Ben Ito"), UN, sp("c", "Cy Mora")];

/** Lays the draggable buttons out 50px apart (jsdom has no layout): a at 0–44, b at 50–94, c at 100–144. */
function layOut() {
  document.querySelectorAll<HTMLElement>("[data-speaker]").forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: i * 50, bottom: i * 50 + 44, left: 0, right: 200, width: 200, height: 44, x: 0, y: i * 50, toJSON: () => ({}) });
  });
}

function pointer(target: EventTarget, type: string, y: number, x = 20) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  Object.defineProperty(e, "pointerType", { value: "mouse" });
  act(() => {
    target.dispatchEvent(e);
  });
}

function setup(over: Partial<RailProps> = {}) {
  const onSelect = vi.fn();
  const onReorder = vi.fn();
  render(<Rail mode="full" speakers={PEOPLE} selected={null} onSelect={onSelect} onReorder={onReorder} {...over} />);
  layOut();
  return { onSelect, onReorder };
}
const btn = (name: string) => within(screen.getByRole("navigation", { name: "Speakers" })).getByRole("button", { name: new RegExp(name) });

afterEach(() => {
  document.documentElement.style.cursor = "";
});

describe("Rail drag", () => {
  it("dragging Ada below Cy gives the new order and does not select anyone", () => {
    const { onSelect, onReorder } = setup();
    const ada = btn("Ada");
    pointer(ada, "pointerdown", 20);
    pointer(window, "pointermove", 60);
    expect(ada.style.transform).toBe("translateY(40px)");
    expect(document.documentElement.style.cursor).toBe("grabbing");
    pointer(window, "pointermove", 140);
    // Ben and Cy slide up one place (Ada's 44px + the 6px gap) to open the gap below Cy
    expect(btn("Ben").style.transform).toBe("translateY(-50px)");
    expect(btn("Cy").style.transform).toBe("translateY(-50px)");
    pointer(window, "pointerup", 140);
    fireEvent.click(ada);
    expect(onReorder).toHaveBeenCalledWith(["b", "c", "a"]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(ada.style.transform).toBe("");
    expect(document.documentElement.style.cursor).toBe("");
  });

  it("dragging Cy to the top lands before Ada", () => {
    const { onReorder } = setup();
    pointer(btn("Cy"), "pointerdown", 120);
    pointer(window, "pointermove", 10);
    expect(btn("Ada").style.transform).toBe("translateY(50px)"); // both slide down one place
    expect(btn("Ben").style.transform).toBe("translateY(50px)");
    pointer(window, "pointerup", 10);
    expect(onReorder).toHaveBeenCalledWith(["c", "a", "b"]);
    expect(btn("Ada").style.transform).toBe("");
  });

  it("a press that moves less than the threshold is a click that selects", () => {
    const { onSelect, onReorder } = setup();
    const ben = btn("Ben");
    pointer(ben, "pointerdown", 70);
    pointer(window, "pointermove", 73);
    pointer(window, "pointerup", 73);
    fireEvent.click(ben);
    expect(onSelect).toHaveBeenCalledWith("b");
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("dropping where the person started changes nothing", () => {
    const { onReorder } = setup();
    pointer(btn("Ben"), "pointerdown", 70);
    pointer(window, "pointermove", 80);
    pointer(window, "pointerup", 80);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("Esc cancels a drag", () => {
    const { onReorder } = setup();
    pointer(btn("Ada"), "pointerdown", 20);
    pointer(window, "pointermove", 140);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    pointer(window, "pointerup", 140);
    expect(onReorder).not.toHaveBeenCalled();
    expect(btn("Ada").style.transform).toBe("");
  });

  it("the dragged button stays within the people, so the rail never grows", () => {
    setup();
    const ben = btn("Ben"); // 50–94, between Ada (0–44) and Cy (100–144)
    pointer(ben, "pointerdown", 70);
    pointer(window, "pointermove", 400);
    expect(ben.style.transform).toBe("translateY(50px)"); // its bottom meets Cy's bottom
    pointer(window, "pointermove", -300);
    expect(ben.style.transform).toBe("translateY(-50px)"); // its top meets Ada's top
    pointer(window, "pointerup", -300);
  });

  it("leaving the window mid-drag cancels it", () => {
    const { onReorder } = setup();
    pointer(btn("Ada"), "pointerdown", 20);
    pointer(window, "pointermove", 140);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    pointer(window, "pointerup", 140);
    expect(onReorder).not.toHaveBeenCalled();
    expect(document.documentElement.style.cursor).toBe("");
  });

  it("Whole board and Unassigned don't drag; without onReorder nobody does", () => {
    setup();
    expect(document.querySelectorAll("[data-speaker]")).toHaveLength(3);
    expect(btn("Whole board").hasAttribute("data-speaker")).toBe(false);
    expect(btn("Unassigned").hasAttribute("data-speaker")).toBe(false);
    document.body.innerHTML = "";
    render(<Rail mode="compact" speakers={PEOPLE} selected={null} onSelect={() => undefined} />);
    expect(document.querySelectorAll("[data-speaker]")).toHaveLength(0);
  });

  it("works in the compact rail too", () => {
    const { onReorder } = setup({ mode: "compact" });
    pointer(btn("Ada Byron"), "pointerdown", 20);
    pointer(window, "pointermove", 75);
    pointer(window, "pointerup", 75);
    expect(onReorder).toHaveBeenCalledWith(["b", "a", "c"]);
  });
});
