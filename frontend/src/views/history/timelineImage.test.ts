// History "Save PNG" (ux-spec §17.7): the image's layout holds every row (not just what fits the window) under the name
// and counts, groups in screen order; the file name names the person, period and scope.
import { describe, expect, it } from "vitest";
import { FIXTURE_HISTORY } from "../../api/mock-fixtures";
import type { PersonHistoryView } from "../../api/types";
import { IMG, imageName, timelineImageLayout } from "./timelineImage";

describe("timelineImageLayout", () => {
  it("lays out every row, group by group, below the header", () => {
    const v = FIXTURE_HISTORY.year!;
    const L = timelineImageLayout(v, 1400);
    expect(L.rows).toHaveLength(v.rows.length);
    expect(L.groups.map((g) => g.label)).toEqual(["Still open", "Done", "Handed off"]);
    expect(L.groups.map((g) => g.count)).toEqual([v.counts.open, v.counts.done, v.counts.handed]);
    expect(L.bodyY).toBe(IMG.pad + IMG.nameH + IMG.countsH + IMG.gapH + IMG.axisH);
    expect(L.height).toBe(L.bodyY + L.groups.length * IMG.groupH + v.rows.length * IMG.rowH + IMG.bottom);
    for (let i = 1; i < L.rows.length; i++) expect(L.rows[i]!.y).toBeGreaterThan(L.rows[i - 1]!.y);
  });
  it("leaves out empty groups", () => {
    const v = { ...FIXTURE_HISTORY.week!, rows: FIXTURE_HISTORY.week!.rows.filter((r) => r.outcome === "done") } as PersonHistoryView;
    expect(timelineImageLayout(v, 1400).groups.map((g) => g.label)).toEqual(["Done"]);
  });
});

describe("imageName", () => {
  it("names the person, period and scope", () => {
    const v = FIXTURE_HISTORY.quarter!;
    expect(imageName(v)).toBe(`Iris Calloway – Quarter, ${v.label}`);
    expect(imageName({ ...v, scope: "site" })).toBe(`Iris Calloway – Quarter, ${v.label} (all of Jira)`);
  });
});
