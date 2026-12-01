// Width factors per style (state/fontMetrics): 1 for Cuisle so its tuned estimates are unchanged; wider for Jira's Inter.
import { afterEach, describe, expect, it } from "vitest";
import type { StandupTab } from "../api/types";
import { tabMeasure } from "../views/standup/tabWidths";
import { settings } from "./app";
import { dataCh, dataWidth, sansWidth } from "./fontMetrics";

afterEach(() => {
  settings.value = {};
});

const tab = { id: 1, name: "Service Platform", spaceKey: "SVC", position: 0, configured: true } as StandupTab;

describe("fontMetrics", () => {
  it("is exactly 1 for the Cuisle style (also when unset), so dataCh is the character count", () => {
    for (const s of [{}, { style: "cuisle" }] as Record<string, string>[]) {
      settings.value = s;
      expect(sansWidth.value).toBe(1);
      expect(dataWidth.value).toBe(1);
      expect(dataCh(8)).toBe(8);
      expect(dataCh(11)).toBe(11);
    }
  });

  it("widens for the Jira style and rounds dataCh up to a tenth", () => {
    settings.value = { style: "jira" };
    expect(sansWidth.value).toBeGreaterThan(1.2);
    expect(dataWidth.value).toBeGreaterThan(1.1);
    expect(dataCh(8)).toBe(9.2);
    expect(dataCh(7)).toBeGreaterThanOrEqual(7 * 1.14);
  });

  it("tabMeasure is unchanged for Cuisle and wider for Jira, in both full and key modes", () => {
    settings.value = {};
    const cuisle = tabMeasure(tab);
    settings.value = { style: "jira" };
    const jira = tabMeasure(tab);
    expect(jira.full).toBeGreaterThan(cuisle.full);
    expect(jira.key).toBeGreaterThan(cuisle.key);
    expect(jira.full - cuisle.full).toBeGreaterThanOrEqual(Math.floor(9 * 0.2 * tab.name.length));
  });
});
