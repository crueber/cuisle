// History layout (ux-spec §17): the Timeline's columns fit the main area at every width, axis labels never overlap and
// keep the majors, rows tighten before the list scrolls, and the Journal's card columns.
import { describe, expect, it } from "vitest";
import type { HistoryTick } from "../api/types";
import { axisLabels, dayMonth, fmtSpan, fracOf, historyRowHeight, journalColumns, timelineColumns, weekdayDayMonth } from "./history";

describe("timelineColumns", () => {
  it("fits the main width exactly at every window size, the title giving way before the track", () => {
    for (const mainW of [700, 788, 908, 1176, 1640, 2400]) {
      const c = timelineColumns(mainW, 8);
      const used = 20 + c.key + c.title + c.track + c.chip + 4 * 10 + 12;
      expect(used).toBeLessThanOrEqual(mainW + 0.5);
      expect(c.track).toBeGreaterThanOrEqual(Math.min(240, mainW - 20 - c.key - c.chip - 52 - 120));
      expect(c.title).toBeGreaterThanOrEqual(120);
    }
    expect(timelineColumns(2400, 8).title).toBe(420); // capped
    expect(timelineColumns(1640, 12).key).toBeGreaterThan(timelineColumns(1640, 8).key); // fits the longest key
  });
});

describe("axisLabels", () => {
  const day = 86_400_000;
  const from = Date.UTC(2026, 10, 1);
  const ticks: HistoryTick[] = Array.from({ length: 30 }, (_, i) => ({
    at: from + i * day, label: i % 7 === 0 ? `${i + 1} Nov` : String(i + 1), major: i % 7 === 0, weekend: false,
  }));
  it("keeps every major tick and never lets two labels touch", () => {
    for (const w of [240, 400, 900]) {
      const kept = [...axisLabels(ticks, from, from + 30 * day, w)].sort((a, b) => a - b);
      for (const i of [0, 7, 14, 21]) if (w >= 400) expect(kept).toContain(i); // (29 Nov would overflow the right edge at 400)
      const xs = kept.map((i) => fracOf(ticks[i]!.at, from, from + 30 * day) * w);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(ticks[kept[i - 1]!]!.label.length * 6.6 + 10 - 0.01);
    }
    expect(axisLabels(ticks, from, from + 30 * day, 2400).size).toBe(30); // room for every label
  });
});

describe("density and the Journal", () => {
  it("rows tighten 38 → 32 → 28, then the list scrolls", () => {
    expect(historyRowHeight(10, 2, 600)).toBe(38);
    expect(historyRowHeight(16, 2, 600)).toBe(32);
    expect(historyRowHeight(19, 2, 600)).toBe(28);
    expect(historyRowHeight(150, 3, 600)).toBe(28);
  });
  it("cards are at least 260 px wide", () => {
    expect(journalColumns(1176)).toBe(3);
    expect(journalColumns(700)).toBe(2);
    expect(journalColumns(400)).toBe(1);
  });
  it("durations read as hours under a day, then days", () => {
    expect(fmtSpan(20 * 60_000)).toBe("1h");
    expect(fmtSpan(5 * 3_600_000)).toBe("5h");
    expect(fmtSpan(4.4 * 86_400_000)).toBe("4d");
  });
});

describe("dates", () => {
  it("use the app's month names, never the locale's (Sep, not Sept)", () => {
    expect(dayMonth(new Date(2026, 8, 15, 12).getTime())).toBe("15 Sep");
    expect(weekdayDayMonth(new Date(2026, 11, 1, 12).getTime())).toBe("Tue 1 Dec");
  });
});
