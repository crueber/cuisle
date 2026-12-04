// History Timeline (ux-spec §17.3): one row per ticket, grouped Still open / Done / Handed off, each a lane-coloured bar
// across the period. The parts someone else had are hatched with their initials; a tick marks when it was finished.
import { useEffect, useRef, useState } from "preact/hooks";
import type { HistoryRow, PersonHistoryView } from "../../api/types";
import { axisLabels, dayMonth, fmtSpan, fracOf, historyRowHeight, timelineColumns } from "../../layout/history";
import { openHistoryTicket } from "../../state/history";
import { contentScale } from "../../state/app";
import { hueOf } from "../../state/lanes";
import { MoreBar } from "../standup/MoreBar";
import { TypeIcon } from "../standup/TicketRow";

const GROUPS: { outcome: string; label: string }[] = [
  { outcome: "open", label: "Still open" },
  { outcome: "done", label: "Done" },
  { outcome: "handed", label: "Handed off" },
];

/** Header 64, title row 56, bar 44, axis 28 and the bottom padding sit outside the scroll area. */
const CHROME = 64 + 56 + 44 + 28 + 10;
const MORE_BAR = 36;

/** How many `sel` items start below the visible part of `el` (above the more bar). Screen geometry, not offsetTop:
 *  the rows sit in positioned groups. */
export function countBelow(el: HTMLElement | null, sel: string): number {
  if (!el) return 0;
  const bottom = el.getBoundingClientRect().bottom - MORE_BAR;
  return Array.from(el.querySelectorAll<HTMLElement>(sel)).filter((r) => r.getBoundingClientRect().top >= bottom).length;
}


/** The outcome chip: "open 17d", "done 16 Dec", "→ SW" (handed on), "→ nobody" (left unassigned). */
export function chipText(r: HistoryRow): string {
  if (r.outcome === "open") return `open ${r.openDays}d`;
  if (r.outcome === "done") return `done ${dayMonth(r.doneAt)}`;
  return `→ ${r.handedToInitials || "nobody"}`;
}

/** The lanes a ticket went through in the period, and how it ended (the row's accessible description). */
export function laneStory(r: HistoryRow): string {
  const lanes = r.times.map((t) => `${t.label} ${fmtSpan(t.ms)}`).join(" · ");
  const end =
    r.outcome === "done"
      ? `done ${dayMonth(r.doneAt)}`
      : r.outcome === "handed"
        ? `handed to ${r.handedToName || "nobody"}${r.doneAt ? `, done ${dayMonth(r.doneAt)}` : ""}`
        : `still open (${r.statusName})`;
  return `${lanes ? `${lanes}; ` : ""}${end}`;
}

/** The row's tooltip: key, title and the lane story. */
export const rowStory = (r: HistoryRow): string => `${r.key} ${r.summary} — ${laneStory(r)}`;

export function HistoryTimeline({ v, mainW, vh, shadeWeekends }: { v: PersonHistoryView; mainW: number; vh: number; shadeWeekends: boolean }) {
  const keyChars = v.rows.reduce((m, r) => Math.max(m, r.key.length), 0);
  const cols = timelineColumns(mainW, keyChars);
  const k = contentScale.value; // design px → CSS px (Large text); the CSS scales its own sizes by --scale
  const groups = GROUPS.map((g) => ({ ...g, rows: v.rows.filter((r) => r.outcome === g.outcome) })).filter((g) => g.rows.length > 0);
  const avail = vh - CHROME;
  const rowH = historyRowHeight(v.rows.length, groups.length, avail);
  const fits = v.rows.length * rowH + groups.length * 34 <= avail;
  const labelled = axisLabels(v.ticks, v.fromMs, v.toMs, cols.track);
  const x = (ms: number) => `${(fracOf(ms, v.fromMs, v.toMs) * 100).toFixed(3)}%`;
  const width = (a: number, b: number) => `${Math.max(0.15, (fracOf(b, v.fromMs, v.toMs) - fracOf(a, v.fromMs, v.toMs)) * 100).toFixed(3)}%`;
  const day = v.resolution === "day" ? (v.toMs - v.fromMs) / Math.max(1, v.ticks.length) : 0;

  const scroller = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(0);
  const measure = () => setBelow(countBelow(scroller.current, ".hs-row"));
  useEffect(measure, [v, rowH, vh]);

  return (
    <div
      class="hs-timeline"
      style={`--hs-key:${cols.key * k}px;--hs-title:${cols.title * k}px;--hs-track:${cols.track * k}px;--hs-chip:${cols.chip * k}px;--hs-row:${rowH}px`}
    >
      <div class="hs-axisrow" aria-hidden="true">
        <span class="hs-legend">
          <i class="hs-legend__mine" /> theirs <i class="hs-legend__other" /> someone else's
        </span>
        <div class="hs-axis">
          {v.ticks.map((t, i) =>
            labelled.has(i) ? (
              <span key={t.at} class={`hs-axis__label${t.major ? " is-major" : ""}`} style={`left:${x(t.at)}`}>
                {t.label}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <div class="hs-scroll" ref={scroller} onScroll={measure}>
        <div class="hs-backdrop" aria-hidden="true">
          {v.ticks.map((t) =>
            shadeWeekends && t.weekend ? (
              <span key={`w${t.at}`} class="hs-weekend" style={`left:${x(t.at)};width:${width(t.at, t.at + day)}`} />
            ) : (
              <span key={`g${t.at}`} class={`hs-grid${t.major ? " is-major" : ""}`} style={`left:${x(t.at)}`} />
            ),
          )}
          {v.nowMs < v.toMs ? <span class="hs-today" style={`left:${x(v.nowMs)}`} /> : null}
        </div>
        {groups.map((g) => (
          <section key={g.outcome} class={`hs-group is-${g.outcome}`} role="group" aria-label={g.label}>
            <h2 class="hs-group__head">
              {g.label} <span class="hs-group__count">{g.rows.length}</span>
            </h2>
            {g.rows.map((r) => (
              <button key={r.issueId} type="button" class="hs-row" title={rowStory(r)} onClick={() => openHistoryTicket(r.issueId)}>
                <TypeIcon type={r.type} done={r.outcome === "done"} />
                <span class="hs-row__key">{r.key}</span>
                <span class="hs-row__title">{r.summary}</span>
                <span class="hs-track">
                  {r.segments.map((s) => (
                    <span
                      key={s.from}
                      class={`hs-seg${s.mine ? "" : " is-other"}`}
                      data-lane={s.lane}
                      data-hue={hueOf(s.lane) || undefined}
                      style={`left:${x(s.from)};width:${width(s.from, s.to)}`}
                    >
                      {!s.mine && s.ownerInitials ? <span class="hs-seg__who">{s.ownerInitials}</span> : null}
                    </span>
                  ))}
                  {r.doneAt > 0 && r.doneAt >= v.fromMs ? <span class="hs-done" style={`left:${x(r.doneAt)}`} /> : null}
                </span>
                <span class={`hs-chip is-${r.outcome}`}>{chipText(r)}</span>
                <span class="sr-only">{laneStory(r)}</span>
              </button>
            ))}
          </section>
        ))}
        <MoreBar visible={!fits} atEnd={below === 0} summary={below > 0 ? `${below} below` : ""} />
      </div>
    </div>
  );
}
