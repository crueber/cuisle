// History mode layout (ux-spec §17): pure functions over the Go view model. Nothing is hidden to fit (invariant 1):
// rows tighten, then the list scrolls; nothing scrolls sideways (invariant 16): every width here fits the main area.
import type { HistoryTick } from "../api/types";
import { shortDay } from "../format";

/** Timeline columns in design px: type icon, key, title, track, outcome chip, plus the gaps between them. */
export interface TimelineColumns {
  key: number;
  title: number;
  track: number;
  chip: number;
}

const ICON = 20;
const GAP = 10;
const PAD = 12; // row padding left + right

/**
 * Splits the main width: the key fits the longest key (mono, ~9.2 px per character at 14 px), the chip a fixed 104, the
 * title takes 30% (between 160 and 420) and the track the rest, never under 240 (the title gives way first).
 */
export function timelineColumns(mainW: number, keyChars: number): TimelineColumns {
  const key = Math.ceil(Math.max(7, keyChars) * 9.2) + 4;
  const chip = 104;
  const fixed = ICON + key + chip + 4 * GAP + PAD;
  const free = Math.max(0, mainW - fixed);
  let title = Math.round(Math.min(420, Math.max(160, free * 0.3)));
  let track = free - title;
  if (track < 240) {
    title = Math.max(120, free - 240);
    track = Math.max(0, free - title);
  }
  return { key, title, track, chip };
}

/** Row heights (design px), roomiest first: rows tighten before the list scrolls (ux-spec §5.5's rule, History's sizes). */
export const HISTORY_ROWS = [38, 32, 28] as const;

/** The roomiest row height at which `rows` rows plus `groups` group headings fit `h`; else the tightest (then it scrolls). */
export function historyRowHeight(rows: number, groups: number, h: number): number {
  for (const r of HISTORY_ROWS) if (rows * r + groups * 34 <= h) return r;
  return HISTORY_ROWS[HISTORY_ROWS.length - 1]!;
}

/** An x position as a fraction of the period (0..1, clamped). */
export function fracOf(ms: number, fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  return Math.min(1, Math.max(0, (ms - fromMs) / (toMs - fromMs)));
}

/** Estimated width of an axis label (12 px sans, ~6.6 px per character, plus 10 px of air). */
const labelW = (s: string) => s.length * 6.6 + 10;

/**
 * Which ticks get a label on a track `trackW` px wide: majors first (Mondays, January), then the rest left to right,
 * keeping only labels that clear their neighbours. Every tick still gets its grid line; only the text thins out.
 */
export function axisLabels(ticks: HistoryTick[], fromMs: number, toMs: number, trackW: number): Set<number> {
  const xs = ticks.map((t) => fracOf(t.at, fromMs, toMs) * trackW);
  const order = ticks.map((_, i) => i).sort((a, b) => Number(ticks[b]!.major) - Number(ticks[a]!.major) || a - b);
  const kept: { l: number; r: number }[] = [];
  const out = new Set<number>();
  for (const i of order) {
    const w = labelW(ticks[i]!.label);
    const l = xs[i]!;
    const r = l + w;
    if (r > trackW + 2) continue;
    if (kept.some((k) => l < k.r && r > k.l)) continue;
    kept.push({ l, r });
    out.add(i);
  }
  return out;
}

/** Journal card columns: as many 260 px (minimum) cards as fit beside the 170 px date column. */
export function journalColumns(mainW: number): number {
  return Math.max(1, Math.floor((mainW - 170 + 8) / (260 + 8)));
}

/** "5h", "4d" for a duration (ms): hours under a day, else whole days (at least 1h). */
export function fmtSpan(ms: number): string {
  const h = ms / 3_600_000;
  if (h < 24) return `${Math.max(1, Math.round(h))}h`;
  return `${Math.round(h / 24)}d`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "16 Nov" in local time, with the app's month names (Go's labels say "Sep", never the locale's "Sept"). */
export function dayMonth(ms: number): string {
  return shortDay(ms);
}

/** "Tue 1 Dec" in local time. */
export function weekdayDayMonth(ms: number): string {
  return `${WEEKDAYS[new Date(ms).getDay()]} ${dayMonth(ms)}`;
}
