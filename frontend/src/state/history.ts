// History mode state (docs/features/history/PLAN.md §2.4, §5; ux-spec §17). The screen paints from what is stored
// (HistoryService.Person, local) and then runs the full search (HistoryService.Fetch, NETWORK) on every landing: a
// person, period, step or scope chosen by the user, or Refresh. Quick key presses are debounced, a superseded fetch is
// cancelled and its late reply dropped. The View toggle (Timeline / Journal) never fetches.
import { batch, effect, signal } from "@preact/signals";
import { api, toAppError } from "../api/index";
import { on } from "../api/events";
import type { HistoryDisplay, HistoryPeriod, HistoryScope, HistoryUI, PersonHistoryView } from "../api/types";
import { navigate, route } from "./route";
import { views } from "./standup";
import { openTicket } from "./ticket";

export interface HistoryPrefs {
  person: string;
  period: HistoryPeriod;
  display: HistoryDisplay;
  scope: HistoryScope;
}

export interface HistoryStatus {
  state: "idle" | "fetching" | "failed";
  phase: string;
  done: number;
  total: number;
  error: string;
  offline: boolean;
}

export const PERIODS: HistoryPeriod[] = ["week", "month", "quarter", "year"];
export const MAX_OFFSET = 50;
const DEBOUNCE_MS = 300;
const DEFAULTS: HistoryPrefs = { person: "", period: "month", display: "timeline", scope: "board" };
const IDLE: HistoryStatus = { state: "idle", phase: "", done: 0, total: 0, error: "", offline: false };

/** Per-standup choices (standup_ui_state.history_*), seeded from the boot object. */
export const historyPrefs = signal<ReadonlyMap<number, HistoryPrefs>>(new Map());
/** Whole periods back from the one ending today (not persisted). */
export const historyOffset = signal(0);
/** The view on screen (null until the first local build lands). */
export const historyView = signal<PersonHistoryView | null>(null);
export const historyStatus = signal<HistoryStatus>(IDLE);

export function seedHistoryPrefs(ui: Record<string, HistoryUI | undefined> | undefined): void {
  const m = new Map<number, HistoryPrefs>();
  for (const [id, h] of Object.entries(ui ?? {})) {
    if (!h) continue;
    m.set(Number(id), {
      person: h.person,
      period: (PERIODS as string[]).includes(h.period) ? (h.period as HistoryPeriod) : "month",
      display: h.view === "journal" ? "journal" : "timeline",
      scope: h.scope === "site" ? "site" : "board",
    });
  }
  historyPrefs.value = m;
}

export function prefsOf(standupId: number): HistoryPrefs {
  return historyPrefs.value.get(standupId) ?? DEFAULTS;
}

/** Changes some of a standup's choices and persists them at once (UI state, like the board grouping). */
function setPrefs(standupId: number, patch: Partial<HistoryPrefs>): void {
  const next = { ...prefsOf(standupId), ...patch };
  historyPrefs.value = new Map(historyPrefs.value).set(standupId, next);
  const h: { person?: string; period?: string; view?: string; scope?: string } = {};
  if (patch.person !== undefined) h.person = patch.person;
  if (patch.period !== undefined) h.period = patch.period;
  if (patch.display !== undefined) h.view = patch.display;
  if (patch.scope !== undefined) h.scope = patch.scope;
  void api().app.setUIState({ standupId, history: h }).catch(() => undefined);
}

/** The person History shows for a standup: the route's, else the remembered one, else the first speaker. */
function personFor(standupId: number, wanted: string | null): string {
  if (wanted && wanted !== "unassigned") return wanted;
  const remembered = prefsOf(standupId).person;
  if (remembered) return remembered;
  const v = views.value.get(standupId);
  return v?.speakers.find((s) => s.included && !s.unassigned)?.id ?? "";
}

/** Switches to History (the mode dropdown, H, the palette). Keeps the standup; the person is the one on screen. */
export function goHistory(standupId?: number, person?: string | null): void {
  const r = route.value;
  const id = standupId ?? (r.view === "standup" || r.view === "history" || r.view === "configure" ? r.standupId : null);
  if (id === null || id === undefined) return;
  const from = person ?? (r.view === "standup" ? r.person : r.view === "history" ? r.person : null);
  historyOffset.value = 0;
  navigate({ view: "history", standupId: id, person: personFor(id, from) || null });
}

/** Back to the standup screen (the mode dropdown, S): on the person History showed when they speak in this standup,
 *  else the whole board. */
export function goSyncUp(): void {
  const r = route.value;
  if (r.view !== "history") return;
  const shown = historyView.value?.standupId === r.standupId ? historyView.value.person.id : r.person;
  const speaks = views.value.get(r.standupId)?.speakers.some((s) => s.id === shown && s.included) ?? false;
  navigate({ view: "standup", standupId: r.standupId, person: speaks ? shown : null });
}

export function setHistoryPerson(accountId: string): void {
  const r = route.value;
  if (r.view !== "history" || r.person === accountId) return;
  setPrefs(r.standupId, { person: accountId });
  navigate({ ...r, person: accountId });
}

export function setHistoryPeriod(period: HistoryPeriod): void {
  const r = route.value;
  if (r.view !== "history") return;
  batch(() => {
    historyOffset.value = 0;
    if (prefsOf(r.standupId).period !== period) setPrefs(r.standupId, { period });
  });
}

/** [ and ]: one whole period earlier (+1) or later (−1); never past the one ending today. */
export function stepHistory(delta: 1 | -1): boolean {
  const next = historyOffset.value + delta;
  if (route.value.view !== "history" || next < 0 || next > MAX_OFFSET) return false;
  historyOffset.value = next;
  return true;
}

export function setHistoryScope(scope: HistoryScope): void {
  const r = route.value;
  if (r.view === "history" && prefsOf(r.standupId).scope !== scope) setPrefs(r.standupId, { scope });
}

/** Timeline ⇄ Journal: display only, never a fetch. */
export function setHistoryDisplay(display: HistoryDisplay): void {
  const r = route.value;
  if (r.view === "history" && prefsOf(r.standupId).display !== display) setPrefs(r.standupId, { display });
}

/** ↑ ↓ in History: the previous or next person in the rail. */
export function stepHistoryPerson(delta: 1 | -1): boolean {
  const r = route.value;
  const people = historyView.value?.people ?? [];
  if (r.view !== "history" || people.length === 0) return false;
  const at = people.findIndex((p) => p.id === r.person);
  const next = people[at < 0 ? 0 : at + delta];
  if (!next) return false;
  setHistoryPerson(next.id);
  return true;
}

/** Opens a History ticket in the modal; J/K follow the view on screen (Timeline rows, or Journal cards newest first). */
export function openHistoryTicket(issueId: number): void {
  const v = historyView.value;
  if (!v || issueId <= 0) return;
  const display = prefsOf(v.standupId).display;
  const order =
    display === "journal"
      ? v.journal.flatMap((b) => b.events.map((e) => v.rows[e.row]?.issueId ?? 0))
      : v.rows.map((r) => r.issueId);
  const steps = Array.from(new Set(order.filter((id) => id > 0)));
  openTicket(v.standupId, issueId, steps.includes(issueId) ? steps : [issueId]);
}

// ── landing: paint from what is stored, then fetch in full ──

interface Landing {
  standupId: number;
  person: string;
  period: HistoryPeriod;
  offset: number;
  scope: HistoryScope;
}

const keyOf = (l: Landing): string => `${l.standupId}|${l.person}|${l.period}|${l.offset}|${l.scope}`;
let current: Landing | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: AbortController | null = null;

function stopFetch(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  inflight?.abort();
  inflight = null;
}

/** The full search for the landing on screen (debounced unless `now`). */
function scheduleFetch(l: Landing, now: boolean): void {
  stopFetch();
  const run = () => {
    timer = null;
    const mySeq = seq;
    const ctrl = new AbortController();
    inflight = ctrl;
    historyStatus.value = { ...IDLE, state: "fetching", phase: "search" };
    api()
      .history.fetch(l.standupId, l.person, l.period, l.offset, l.scope, ctrl.signal)
      .then((v) => {
        if (mySeq !== seq || ctrl.signal.aborted) return;
        batch(() => {
          historyView.value = v;
          historyStatus.value = IDLE;
        });
      })
      .catch((e: unknown) => {
        if (mySeq !== seq || ctrl.signal.aborted) return;
        const err = toAppError(e);
        historyStatus.value = { ...IDLE, state: "failed", error: err.message, offline: err.code === "offline" };
      })
      .finally(() => {
        if (inflight === ctrl) inflight = null;
      });
  };
  if (now) run();
  else timer = setTimeout(run, DEBOUNCE_MS);
}

function land(l: Landing): void {
  const mySeq = ++seq;
  current = l;
  stopFetch();
  historyStatus.value = { ...IDLE, state: "fetching", phase: "search" };
  api()
    .history.person(l.standupId, l.person, l.period, l.offset, l.scope)
    .then((v) => {
      if (mySeq === seq) historyView.value = v;
    })
    .catch((e: unknown) => {
      if (mySeq === seq) historyStatus.value = { ...IDLE, state: "failed", error: toAppError(e).message };
    });
  scheduleFetch(l, false);
}

/** Refresh / R in History: the full search again, at once. */
export function refreshHistory(): void {
  if (!current || route.value.view !== "history") return;
  seq++;
  scheduleFetch(current, true);
}

/** Watches the route and choices; lands on every change of person, period, step or scope. Returns the uninstaller. */
export function installHistory(): () => void {
  const offRoute = effect(() => {
    const r = route.value;
    if (r.view !== "history") {
      if (current) {
        current = null;
        seq++;
        stopFetch();
        historyStatus.value = IDLE;
      }
      return;
    }
    const prefs = prefsOf(r.standupId);
    const person = r.person ?? personFor(r.standupId, null);
    if (!person) return;
    const l: Landing = { standupId: r.standupId, person, period: prefs.period, offset: historyOffset.value, scope: prefs.scope };
    if (current && keyOf(current) === keyOf(l)) return;
    land(l);
  });
  // A write from the ticket modal (transition, assign, flag) changed a row on screen: rebuild from what is stored, never
  // a search. A search in flight returns the change anyway, so it is left to land.
  const offTicket = on("ticket:updated", (p) => {
    const l = current;
    const v = historyView.value;
    if (!l || inflight || !v || !v.rows.some((r) => r.issueId === p.issueId)) return;
    const mySeq = seq;
    void api()
      .history.person(l.standupId, l.person, l.period, l.offset, l.scope)
      .then((fresh) => {
        if (mySeq === seq && current === l) historyView.value = fresh;
      })
      .catch(() => undefined);
  });
  const offProgress = on("history:progress", (p) => {
    if (!current || p.standupId !== current.standupId || p.person !== current.person) return;
    if (historyStatus.value.state !== "fetching") return;
    historyStatus.value = { ...historyStatus.value, phase: p.phase, done: p.done, total: p.total };
  });
  return () => {
    offRoute();
    offTicket();
    offProgress();
    stopFetch();
    current = null;
    seq++;
  };
}
