// History mode state (docs/features/history/PLAN.md §2.4, §5): every landing paints from what is stored, then runs the
// full search after a short debounce; a quick second landing cancels the first; the View toggle never fetches; choices
// persist per standup; J/K follow the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setApi, wailsApi } from "../api";
import { setEventBus, wailsBus } from "../api/events";
import { createMockApi, type MockApi } from "../api/mock";
import { FIXTURE_VIEWS } from "../api/mock-fixtures";
import {
  goHistory,
  goSyncUp,
  historyOffset,
  historyStatus,
  historyView,
  installHistory,
  openHistoryTicket,
  prefsOf,
  refreshHistory,
  seedHistoryPrefs,
  setHistoryDisplay,
  setHistoryPeriod,
  setHistoryPerson,
  setHistoryScope,
  stepHistory,
  stepHistoryPerson,
} from "./history";
import { route } from "./route";
import { views } from "./standup";
import { closeTicket, ticketSession } from "./ticket";

let mock: MockApi;
let uninstall: () => void;
const calls = (m: string) => mock.calls.filter((c) => c.method === m);
const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
  mock = createMockApi();
  setApi(mock);
  setEventBus(mock.bus);
  views.value = new Map([[1, FIXTURE_VIEWS[0]!]]);
  seedHistoryPrefs({});
  historyOffset.value = 0;
  historyView.value = null;
  route.value = { view: "standup", standupId: 1, person: "iris" };
  uninstall = installHistory();
});
afterEach(() => {
  uninstall();
  closeTicket();
  vi.useRealTimers();
  setApi(wailsApi);
  setEventBus(wailsBus);
});

describe("landing", () => {
  it("H from a person opens History on them, paints from what is stored, then runs the full search once", async () => {
    goHistory();
    expect(route.value).toEqual({ view: "history", standupId: 1, person: "iris" });
    await settle();
    expect(calls("history.person")).toHaveLength(1);
    expect(calls("history.fetch")).toHaveLength(0); // debounced
    expect(historyView.value?.fetch.fetchedAt).toBe(0);
    expect(historyStatus.value.state).toBe("fetching");
    await settle(400);
    expect(calls("history.fetch").map((c) => c.args)).toEqual([[1, "iris", "month", 0, "board"]]);
    expect(historyView.value?.rows.length).toBeGreaterThan(0);
    expect(historyView.value?.fetch.fetchedAt).toBeGreaterThan(0);
    expect(historyStatus.value.state).toBe("idle");
  });

  it("from the whole board it opens on the remembered person, else the first speaker", async () => {
    route.value = { view: "standup", standupId: 1, person: null };
    goHistory();
    await settle(400);
    const first = FIXTURE_VIEWS[0]!.speakers.find((s) => s.included && !s.unassigned)!.id;
    expect(calls("history.fetch")[0]?.args[1]).toBe(first);
    goSyncUp();
    seedHistoryPrefs({ "1": { person: "paloma", period: "year", view: "journal", scope: "site" } });
    route.value = { view: "standup", standupId: 1, person: null };
    goHistory();
    await settle(400);
    expect(calls("history.fetch").at(-1)?.args).toEqual([1, "paloma", "year", 0, "site"]);
  });

  it("quick changes are debounced into one search for where you land", async () => {
    goHistory();
    await settle(100);
    setHistoryPeriod("week");
    await settle(100);
    setHistoryPeriod("quarter");
    await settle(100);
    stepHistory(1);
    await settle(400);
    expect(calls("history.fetch").map((c) => c.args)).toEqual([[1, "iris", "quarter", 1, "board"]]);
    expect(calls("history.person")).toHaveLength(4); // every landing paints at once
  });

  it("the View toggle never searches; scope and person do", async () => {
    goHistory();
    await settle(400);
    mock.resetCalls();
    setHistoryDisplay("journal");
    await settle(400);
    expect(mock.calls.filter((c) => c.method.startsWith("history."))).toEqual([]);
    expect(calls("app.setUIState").map((c) => c.args[0])).toContainEqual({ standupId: 1, history: { view: "journal" } });
    setHistoryScope("site");
    await settle(400);
    setHistoryPerson("paloma");
    await settle(400);
    expect(calls("history.fetch").map((c) => c.args)).toEqual([
      [1, "iris", "month", 0, "site"],
      [1, "paloma", "month", 0, "site"],
    ]);
    expect(prefsOf(1)).toEqual({ person: "paloma", period: "month", display: "journal", scope: "site" });
  });

  it("Refresh searches again at once; leaving History stops a pending search", async () => {
    goHistory();
    await settle(400);
    refreshHistory();
    await settle();
    expect(calls("history.fetch")).toHaveLength(2);
    setHistoryPeriod("year");
    goSyncUp();
    await settle(400);
    expect(calls("history.fetch")).toHaveLength(2);
    expect(historyStatus.value.state).toBe("idle");
  });

  it("a failed search keeps what is shown and says so", async () => {
    mock = createMockApi({ failures: { "history.fetch": { code: "offline", message: "Offline." } } });
    setApi(mock);
    goHistory();
    await settle(400);
    expect(historyView.value?.rows.length).toBeGreaterThan(0);
    expect(historyStatus.value).toMatchObject({ state: "failed", offline: true });
  });
});

describe("back to Sync up", () => {
  it("S returns to the person History showed when they speak here, else the whole board", async () => {
    goHistory();
    await settle(400);
    goSyncUp();
    expect(route.value).toEqual({ view: "standup", standupId: 1, person: "iris" });
    goHistory();
    setHistoryPerson("someone-from-elsewhere");
    await settle(400);
    goSyncUp();
    expect(route.value).toEqual({ view: "standup", standupId: 1, person: null });
  });
});

describe("stepping", () => {
  it("[ and ] move whole periods, never past today and at most 50 back", async () => {
    goHistory();
    expect(stepHistory(-1)).toBe(false);
    expect(stepHistory(1)).toBe(true);
    expect(historyOffset.value).toBe(1);
    historyOffset.value = 50;
    expect(stepHistory(1)).toBe(false);
    setHistoryPeriod("week"); // a new period starts again from today
    expect(historyOffset.value).toBe(0);
  });

  it("↑ ↓ walk the rail", async () => {
    goHistory();
    await settle(400);
    const people = historyView.value!.people.map((p) => p.id);
    expect(stepHistoryPerson(1)).toBe(true);
    expect(route.value).toMatchObject({ person: people[1] });
    expect(stepHistoryPerson(-1)).toBe(true);
    expect(stepHistoryPerson(-1)).toBe(false);
  });
});

describe("after a write in the ticket modal", () => {
  it("a row on screen rebuilds from what is stored (no search); another ticket does nothing", async () => {
    goHistory();
    await settle(400);
    const id = historyView.value!.rows[0]!.issueId;
    mock.resetCalls();
    mock.bus.emit("ticket:updated", { issueId: id, key: "MOB-1", standupIds: [1], cause: "write", changed: ["status"] });
    await settle();
    expect(mock.calls.map((c) => c.method)).toEqual(["history.person"]);
    mock.resetCalls();
    mock.bus.emit("ticket:updated", { issueId: 999_999, key: "X-1", standupIds: [1], cause: "write", changed: ["status"] });
    await settle();
    expect(mock.calls).toEqual([]);
  });
});

describe("openHistoryTicket", () => {
  it("J/K follow the Timeline rows, or the Journal cards newest first", async () => {
    goHistory();
    await settle(400);
    const v = historyView.value!;
    const id = v.rows[2]!.issueId;
    openHistoryTicket(id);
    expect(ticketSession.value).toMatchObject({ standupId: 1, issueId: id, steps: v.rows.map((r) => r.issueId) });
    setHistoryDisplay("journal");
    openHistoryTicket(id);
    const journal = Array.from(new Set(v.journal.flatMap((b) => b.events.map((e) => v.rows[e.row]!.issueId))));
    expect(ticketSession.value?.steps).toEqual(journal);
  });
});
