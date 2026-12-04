// History screen (ux-spec §17): the Timeline's groups, chips and rail counts, the Journal's bands, the mode dropdown,
// History's keys and the header's status text. Rendered against the real mock facade (Iris's Go golden per period).
import { act, fireEvent, render, screen, within } from "@testing-library/preact";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setApi, wailsApi } from "../../api";
import { setEventBus, wailsBus } from "../../api/events";
import { createMockApi, type MockApi } from "../../api/mock";
import { FIXTURE_HISTORY, FIXTURE_VIEWS } from "../../api/mock-fixtures";
import type { HistoryBucket, HistoryRow } from "../../api/types";
import { handleGlobalKey } from "../../keys";
import { historyOffset, historyStatus, historyView, installHistory, prefsOf, seedHistoryPrefs } from "../../state/history";
import { route } from "../../state/route";
import { views } from "../../state/standup";
import { closeTicket, ticketSession } from "../../state/ticket";
import { historyLabel } from "../standup/headerText";
import { ModeSwitch } from "../standup/ModeSwitch";
import { HistoryScreen, countsText } from "./HistoryScreen";
import { bands, eventText } from "./HistoryJournal";
import { chipText, laneStory } from "./HistoryTimeline";

let mock: MockApi;
let uninstall: () => void;
const settle = async (ms = 400) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const key = (k: string) => act(() => void handleGlobalKey(new KeyboardEvent("keydown", { key: k })));
const AXE = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers();
  mock = createMockApi();
  setApi(mock);
  setEventBus(mock.bus);
  views.value = new Map([[1, FIXTURE_VIEWS[0]!]]);
  seedHistoryPrefs({});
  historyOffset.value = 0;
  historyView.value = null;
  route.value = { view: "history", standupId: 1, person: "iris" };
  uninstall = installHistory();
});
afterEach(() => {
  uninstall();
  closeTicket();
  vi.useRealTimers();
  setApi(wailsApi);
  setEventBus(wailsBus);
});

describe("Timeline", () => {
  it("groups Still open, Done, Handed off with the title's counts, and opens a ticket on click", async () => {
    render(<HistoryScreen />);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Iris Calloway");
    const v = historyView.value!;
    expect(screen.getByText(countsText(v))).toBeTruthy();
    const open = screen.getByRole("group", { name: "Still open" });
    expect(within(open).getAllByRole("button")).toHaveLength(v.counts.open);
    expect(screen.getByRole("group", { name: "Done" })).toBeTruthy();
    const first = within(open).getAllByRole("button")[0]!;
    fireEvent.click(first);
    expect(ticketSession.value?.issueId).toBe(v.rows[0]!.issueId);
  });

  it("the rail shows a count only where a search is stored (never a fetch for it)", async () => {
    render(<HistoryScreen />);
    await settle();
    const rail = screen.getByRole("navigation", { name: "People" });
    const iris = within(rail).getByRole("button", { name: /Iris/ });
    expect(iris.getAttribute("aria-pressed")).toBe("true");
    expect(within(iris).getByText(String(historyView.value!.rows.length))).toBeTruthy();
    const silas = within(rail).getByRole("button", { name: /Silas/ });
    expect(silas.querySelector(".sf-rail__count")?.textContent).toBe("");
    expect(mock.calls.filter((c) => c.method === "history.fetch").every((c) => c.args[1] === "iris")).toBe(true);
  });

  it("the period, View and Scope controls change the screen; nothing scrolls sideways in the markup", async () => {
    const { container } = render(<HistoryScreen />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    await settle();
    expect(prefsOf(1).period).toBe("year");
    expect(screen.getByText(historyView.value!.label)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Journal" }));
    expect(container.querySelector(".hs-journal")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All of Jira" }));
    await settle();
    expect(prefsOf(1).scope).toBe("site");
    vi.useRealTimers(); // axe schedules with real timers
    expect((await axe.run(container, AXE)).violations.map((x) => x.id)).toEqual([]);
  });

  it("says so when a period holds nothing for the person", async () => {
    render(<HistoryScreen />);
    await settle();
    act(() => {
      route.value = { view: "history", standupId: 1, person: "paloma" };
    });
    await settle();
    expect(screen.getByText(/Nothing was .*'s in this period on this board\./)).toBeTruthy();
  });

  it("chips and stories read the outcome", () => {
    const row = (over: Partial<HistoryRow>) => ({ ...FIXTURE_HISTORY.month!.rows[0]!, ...over }) as HistoryRow;
    expect(chipText(row({ outcome: "open", openDays: 17 }))).toBe("open 17d");
    expect(chipText(row({ outcome: "handed", handedToInitials: "SW" }))).toBe("→ SW");
    expect(chipText(row({ outcome: "handed", handedToInitials: "" }))).toBe("→ nobody");
    expect(chipText(row({ outcome: "done", doneAt: Date.UTC(2026, 10, 16, 12) }))).toBe("done 16 Nov");
    expect(laneStory(row({ outcome: "open", statusName: "QA", times: [{ lane: "prog", label: "In Progress", ms: 4 * 86_400_000 }] }))).toBe(
      "In Progress 4d; still open (QA)",
    );
  });
});

describe("Journal", () => {
  it("folds runs of empty bands and names each event", () => {
    const b = (label: string, n: number) => ({ from: n, to: n + 1, label, finished: 0, started: 0, events: n ? [{ at: 1, kind: "started", row: 0, other: "", otherName: "", otherInitials: "" }] : [] }) as HistoryBucket;
    const out = bands([b("Wed", 1), b("Tue", 0), b("Mon", 0), b("Sun", 2), b("Sat", 0)]);
    expect(out.map((x) => (x.kind === "busy" ? x.bucket.label : `${x.to.label}–${x.from.label}`))).toEqual(["Wed", "Mon–Tue", "Sun", "Sat–Sat"]);
    const e = { at: 0, row: 0, other: "u", otherName: "Silas Webb", otherInitials: "SW" };
    expect(eventText({ ...e, kind: "handed" })).toBe("Handed to SW");
    expect(eventText({ ...e, kind: "received" })).toBe("From SW");
    expect(eventText({ ...e, kind: "finished" })).toBe("Finished");
  });
});

describe("mode dropdown and keys", () => {
  it("SYNC UP and HISTORY switch the screen; H and S do the same", async () => {
    act(() => {
      route.value = { view: "standup", standupId: 1, person: "iris" };
    });
    render(<ModeSwitch mode="standup" />);
    fireEvent.click(screen.getByRole("button", { name: /^Mode: Sync up/ }));
    fireEvent.click(screen.getByRole("option", { name: /History/ }));
    expect(route.value).toEqual({ view: "history", standupId: 1, person: "iris" });
    key("s");
    expect(route.value.view).toBe("standup");
    key("h");
    expect(route.value.view).toBe("history");
  });

  it("W M Q Y pick the period, [ ] step, V flips the view, R searches again", async () => {
    await settle();
    key("y");
    expect(prefsOf(1).period).toBe("year");
    key("[");
    expect(historyOffset.value).toBe(1);
    key("]");
    expect(historyOffset.value).toBe(0);
    key("v");
    expect(prefsOf(1).display).toBe("journal");
    await settle();
    const before = mock.calls.filter((c) => c.method === "history.fetch").length;
    key("r");
    await settle(0);
    expect(mock.calls.filter((c) => c.method === "history.fetch").length).toBe(before + 1);
  });
});

describe("header status", () => {
  it("says what is happening and where the tickets came from", async () => {
    await settle();
    const v = historyView.value!;
    const now = v.fetch.fetchedAt + 5 * 60_000;
    expect(historyLabel(historyStatus.value, v, now).text).toBe(`${v.fetch.total} from the ${v.boardName} · 5 min ago`);
    expect(historyLabel({ ...historyStatus.value, state: "fetching", phase: "issues", done: 2, total: 5 }, v, now).text).toBe("Searching Jira · issues 2/5");
    expect(historyLabel({ ...historyStatus.value, state: "failed", offline: true }, v, now)).toEqual({ text: "offline · showing what was stored", alert: true });
    expect(historyLabel(historyStatus.value, { ...v, fetch: { fetchedAt: 0, total: 0, hydrated: 0 } }, now).text).toBe("showing what is local");
  });
});
