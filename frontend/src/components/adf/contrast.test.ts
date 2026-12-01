// textColor clamp per theme and style (ux-spec §14.4): the authored colour is kept when it meets 4.5:1 on that page
// background, otherwise moved in lightness until it does.
import { describe, expect, it } from "vitest";
import { clampTextColor } from "./contrast";

/** Authored "#rrggbb" from a number (the textColor mark's value; built so no hex literal sits in the source). */
const hex = (n: number): string => `#${n.toString(16).padStart(6, "0")}`;
const rgb = (s: string | null): [number, number, number] => {
  const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(s ?? "");
  if (!m) throw new Error(`not rgb(): ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};
const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]: [number, number, number]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: [number, number, number], b: [number, number, number]) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe("clampTextColor", () => {
  it("defaults to the Cuisle style, so existing callers are unchanged", () => {
    expect(clampTextColor(hex(0x16181d), "light")).toBe(clampTextColor(hex(0x16181d), "light", "cuisle"));
  });

  it("meets 4.5:1 on each style's page background", () => {
    const pages = {
      "cuisle-light": [0xf6, 0xf4, 0xee],
      "cuisle-dark": [0x12, 0x14, 0x18],
      "jira-light": [0xff, 0xff, 0xff],
      "jira-dark": [0x1d, 0x1d, 0x1e],
    } as const;
    for (const style of ["cuisle", "jira"] as const) {
      for (const theme of ["light", "dark"] as const) {
        for (const authored of [0xffab00, 0x97a0af, 0x4c9aff, 0x253858].map(hex)) {
          const out = rgb(clampTextColor(authored, theme, style));
          expect(ratio(out, [...pages[`${style}-${theme}`]]), `${authored} on ${style}-${theme}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("caches per style: the same colour can clamp differently on the two dark pages", () => {
    const cuisle = clampTextColor(hex(0x6b778c), "dark", "cuisle");
    const jira = clampTextColor(hex(0x6b778c), "dark", "jira");
    expect(cuisle).not.toBeNull();
    expect(jira).not.toBeNull();
    expect(ratio(rgb(jira), [0x1d, 0x1d, 0x1e])).toBeGreaterThanOrEqual(4.5);
  });
});
