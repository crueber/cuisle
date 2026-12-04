// History Journal (ux-spec §17.4): what happened, newest first, in bands of a day (week, month), a week (quarter) or a
// month (year). A card per event: Started, Finished, Handed to, From. Runs of empty bands fold into one quiet line.
import { useEffect, useRef, useState } from "preact/hooks";
import type { HistoryBucket, HistoryEvent, PersonHistoryView } from "../../api/types";
import { journalColumns, weekdayDayMonth as when } from "../../layout/history";
import { openHistoryTicket } from "../../state/history";
import { hueOf } from "../../state/lanes";
import { MoreBar } from "../standup/MoreBar";
import { TypeIcon } from "../standup/TicketRow";
import { countBelow } from "./HistoryTimeline";

/** The card's event line: "Finished", "Started", "Handed to SW", "From NA", "Assigned". */
export function eventText(e: HistoryEvent): string {
  switch (e.kind) {
    case "finished":
      return "Finished";
    case "started":
      return "Started";
    case "handed":
      return `Handed to ${e.otherInitials || "nobody"}`;
    case "received":
      return `From ${e.otherInitials || "nobody"}`;
    default:
      return "Assigned";
  }
}

/** The lane colour along the card's left edge for each kind of event. */
const EDGE: Record<string, string> = { finished: "done", started: "prog", handed: "todo", received: "review", assigned: "review" };

type Band = { kind: "busy"; bucket: HistoryBucket } | { kind: "quiet"; from: HistoryBucket; to: HistoryBucket };

/** Folds runs of empty buckets (newest first) into one quiet band. */
export function bands(journal: HistoryBucket[]): Band[] {
  const out: Band[] = [];
  for (const b of journal) {
    const last = out[out.length - 1];
    if (b.events.length > 0) out.push({ kind: "busy", bucket: b });
    else if (last?.kind === "quiet") last.to = b;
    else out.push({ kind: "quiet", from: b, to: b });
  }
  return out;
}


export function HistoryJournal({ v, mainW }: { v: PersonHistoryView; mainW: number }) {
  const cols = journalColumns(mainW);
  const first = v.person.first;
  const scroller = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ below: 0, scrolls: false });
  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    setState({ below: countBelow(el, ".hs-card"), scrolls: el.scrollHeight > el.clientHeight + 1 });
  };
  useEffect(measure, [v, cols]);
  return (
    <div class="hs-journal" style={`--hs-cols:${cols}`} ref={scroller} onScroll={measure}>
      {bands(v.journal).map((band) => {
        if (band.kind === "quiet") {
          const label = band.from === band.to ? band.from.label : `${band.to.label} – ${band.from.label}`;
          return (
            <div key={band.from.from} class="hs-band is-quiet">
              <span class="hs-when">{label}</span>
              <span class="hs-none">{`Nothing for ${first}`}</span>
            </div>
          );
        }
        const b = band.bucket;
        return (
          <section key={b.from} class="hs-band" role="group" aria-label={b.label}>
            <div class="hs-when">
              <b>{b.label}</b>
              <small>{`${b.finished} finished · ${b.started} started`}</small>
            </div>
            <div class="hs-cards">
              {b.events.map((e) => {
                const r = v.rows[e.row];
                if (!r) return null;
                const start = r.segments[0]?.from ?? v.fromMs;
                const end = Math.max(r.segments[r.segments.length - 1]?.to ?? v.toMs, r.doneAt, start + 1);
                return (
                  <button
                    key={`${e.at}-${e.kind}-${r.issueId}`}
                    type="button"
                    class="hs-card"
                    data-lane={EDGE[e.kind] ?? "todo"}
                    title={e.otherName ? `${eventText(e)} (${e.otherName})` : undefined}
                    onClick={() => openHistoryTicket(r.issueId)}
                  >
                    <span class="hs-card__top">
                      <span class="hs-card__ev">{eventText(e)}</span> <span>{when(e.at)}</span>
                    </span>
                    <span class="hs-card__main">
                      <TypeIcon type={r.type} />
                      <span class="hs-row__key">{r.key}</span>
                      <span class="hs-row__title">{r.summary}</span>
                    </span>
                    <span class="hs-life" aria-hidden="true">
                      {r.segments.map((s) => (
                        <span
                          key={s.from}
                          class={`hs-seg${s.mine ? "" : " is-other"}`}
                          data-lane={s.lane}
                          data-hue={hueOf(s.lane) || undefined}
                          style={`left:${(((s.from - start) / (end - start)) * 100).toFixed(2)}%;width:${Math.max(1, ((s.to - s.from) / (end - start)) * 100).toFixed(2)}%`}
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      <MoreBar visible={state.scrolls} atEnd={state.below === 0} summary={state.below > 0 ? `${state.below} below` : ""} />
    </div>
  );
}
