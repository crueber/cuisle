// The speaking order dragged in the Sync up rail (ux-spec §2.2): railOrder, moveBefore, setSpeakingOrder (shown at once,
// saved one after another, the view re-requested once the last save lands) and ⌥↑ / ⌥↓ (moveCurrentSpeaker).
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Api, SpeakerView, StandupView } from "../api/index";

type Fake = Record<string, Record<string, Mock>>;

const sp = (id: string, over: Partial<SpeakerView> = {}): SpeakerView => ({
  id, name: id.toUpperCase(), first: id, initials: id.slice(0, 2).toUpperCase(), unassigned: false, included: true,
  active: 1, done: 0, lanes: [], shown: 1, handedOff: 0, ...over,
});
const UN = sp("unassigned", { unassigned: true });
const view = (speakers: SpeakerView[], rev = 1): StandupView =>
  ({ standupId: 1, rev, name: "S1", speakers, tickets: [], lanes: [], axis: [], backlog: [], warnings: [] }) as unknown as StandupView;

async function boot(speakers: SpeakerView[]) {
  vi.resetModules();
  const idx = await import("../api/index");
  const events = await import("../api/events");
  const fake: Fake = {};
  for (const [svc, methods] of Object.entries(idx.wailsApi)) {
    const f: Record<string, Mock> = (fake[svc] = {});
    for (const m of Object.keys(methods)) f[m] = vi.fn(async () => undefined);
  }
  fake["config"]!["setSpeakingOrder"]!.mockImplementation(async () => ({ rev: 2, savedAt: 0, needsSync: false }));
  idx.setApi(fake as unknown as Api);
  events.setEventBus(events.createMemoryBus());
  const R = await import("./route");
  const S = await import("./standup");
  const U = await import("./ui");
  S.views.value = new Map([[1, view(speakers)]]);
  R.route.value = { view: "standup", standupId: 1, person: null };
  return { fake, R, S, U };
}
const ids = (v: StandupView | undefined) => (v?.speakers ?? []).map((s) => s.id);
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.restoreAllMocks());

describe("railOrder and moveBefore", () => {
  it("the rail's draggable people are the included speakers, never Unassigned", async () => {
    const { S } = await boot([UN, sp("a"), sp("x", { included: false }), sp("b")]);
    expect(S.railOrder(S.views.value.get(1)!)).toEqual(["a", "b"]);
  });

  it("moves before a person or to the end, and says when nothing moves", async () => {
    const { S } = await boot([]);
    expect(S.moveBefore(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
    expect(S.moveBefore(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(S.moveBefore(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(S.moveBefore(["a", "b", "c"], "a", "b")).toBeNull(); // already just before b
    expect(S.moveBefore(["a", "b", "c"], "c", null)).toBeNull();
    expect(S.moveBefore(["a", "b", "c"], "b", "b")).toBeNull();
    expect(S.moveBefore(["a", "b", "c"], "zz", "a")).toBeNull();
  });
});

describe("setSpeakingOrder", () => {
  it("shows the order at once (Unassigned and excluded people stay where they are), saves it and re-requests the view", async () => {
    const { S, fake } = await boot([sp("a"), sp("b"), UN, sp("c"), sp("x", { included: false })]);
    fake["standup"]!["view"]!.mockImplementation(async () => view([sp("c"), sp("a"), UN, sp("b"), sp("x", { included: false })], 2));
    S.setSpeakingOrder(1, ["c", "a", "b"]);
    expect(ids(S.views.value.get(1))).toEqual(["c", "a", "unassigned", "b", "x"]);
    await flush();
    await flush();
    expect(fake["config"]!["setSpeakingOrder"]).toHaveBeenCalledWith(1, ["c", "a", "b"]);
    expect(fake["standup"]!["view"]).toHaveBeenCalledTimes(1);
    expect(S.views.value.get(1)?.rev).toBe(2);
  });

  it("quick drags are saved in order and the view is re-requested once, after the last", async () => {
    const { S, fake } = await boot([sp("a"), sp("b"), sp("c")]);
    const sent: string[][] = [];
    let release!: () => void;
    fake["config"]!["setSpeakingOrder"]!.mockImplementation(async (_id: number, order: string[]) => {
      sent.push(order);
      if (sent.length === 1) await new Promise<void>((r) => (release = r));
      return { rev: 2, savedAt: 0, needsSync: false };
    });
    fake["standup"]!["view"]!.mockImplementation(async () => view([sp("c"), sp("b"), sp("a")], 3));
    S.setSpeakingOrder(1, ["b", "a", "c"]);
    S.setSpeakingOrder(1, ["c", "b", "a"]);
    expect(ids(S.views.value.get(1))).toEqual(["c", "b", "a"]);
    await flush();
    release();
    for (let i = 0; i < 5; i++) await flush();
    expect(sent).toEqual([["b", "a", "c"], ["c", "b", "a"]]);
    expect(fake["standup"]!["view"]).toHaveBeenCalledTimes(1);
  });

  it("a failed save says so and shows the stored order again", async () => {
    const { S, U, fake } = await boot([sp("a"), sp("b")]);
    fake["config"]!["setSpeakingOrder"]!.mockRejectedValue({ code: "db", message: "Could not save." });
    fake["standup"]!["view"]!.mockImplementation(async () => view([sp("a"), sp("b")], 1));
    S.setSpeakingOrder(1, ["b", "a"]);
    for (let i = 0; i < 5; i++) await flush();
    expect(ids(S.views.value.get(1))).toEqual(["a", "b"]);
    expect(U.banners.value.some((b) => b.kind === "error")).toBe(true);
  });
});

describe("⌥↑ / ⌥↓", () => {
  it("moves the person on screen one place; not on the whole board, not past an end", async () => {
    const { S, R, fake } = await boot([sp("a"), sp("b"), UN, sp("c")]);
    expect(S.moveCurrentSpeaker(1)).toBe(false); // whole board
    R.route.value = { view: "standup", standupId: 1, person: "b" };
    expect(S.moveCurrentSpeaker(1)).toBe(true);
    expect(ids(S.views.value.get(1))).toEqual(["a", "c", "unassigned", "b"]);
    expect(S.moveCurrentSpeaker(1)).toBe(false); // last
    R.route.value = { view: "standup", standupId: 1, person: "unassigned" };
    expect(S.moveCurrentSpeaker(-1)).toBe(false); // Unassigned doesn't move
    await flush();
    expect(fake["config"]!["setSpeakingOrder"]).toHaveBeenCalledWith(1, ["a", "c", "b"]);
  });

  it("the keys reach it from the global handler on the standup screen only", async () => {
    const { R, S } = await boot([sp("a"), sp("b")]);
    const { handleGlobalKey } = await import("../keys");
    R.route.value = { view: "standup", standupId: 1, person: "b" };
    expect(handleGlobalKey(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true }))).toBe(true);
    expect(ids(S.views.value.get(1))).toEqual(["b", "a"]);
    expect(R.route.value).toEqual({ view: "standup", standupId: 1, person: "b" }); // ⌥↑ doesn't change speaker
    R.route.value = { view: "configure", standupId: 1 } as never;
    expect(handleGlobalKey(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true }))).toBe(false);
  });
});
