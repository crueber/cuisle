// Speaker rail (ux-spec §2.2): full (208px, names) or compact (76px, initials). Shows included speakers only, in the order given; it never
// hides people and does no repositioning (the view already places Unassigned first, last or skipped).
// Dragging a person (mouse or pen, past a few pixels) sets a new speaking order through onReorder; a short press still selects.
// Whole board and Unassigned don't drag. The dragged button follows the pointer and the people it passes slide aside to
// open the gap where it will land, all with transforms, so nothing in the page reflows or grows while dragging
// (invariant 16).
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../../components/Icon";
import { tabStandups } from "../../state/app";
import { findKeyLabel } from "../../state/palette";
import { moveBefore } from "../../state/standup";
import { shuffledText } from "./headerText";
import type { RailProps } from "./props";

/** "Dec 14th, 02:11p" (the last shuffle) under Speaking order: the hint's type, tucked under the caps (ux-spec §2.2). */
const SHUFFLED_STYLE = {
  margin: "calc(var(--zoom) * -2px) calc(var(--zoom) * 12px) calc(var(--zoom) * 6px)",
  fontFamily: "var(--font-family-mono)",
  fontSize: "calc(var(--zoom) * var(--font-size-micro))",
  color: "var(--color-muted)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

/** How far the pointer moves before a press becomes a drag. */
const DRAG_PX = 6;

interface Live {
  id: string;
  dy: number;
  order: string[]; // the draggable people before the drag
  next: string[] | null; // the order if dropped now; null = back where they were
  pitch: number; // the dragged button's height plus the gap: how far the people it passes slide
}

export function Rail(props: RailProps) {
  const { mode, speakers, selected, onSelect, onReorder, shuffledAt } = props;
  const full = mode === "full";
  const people = speakers.filter((s) => s.included);
  const standupCount = Math.max(1, tabStandups().length);
  // The full rail shows first names; two people sharing one get their full names so they stay distinguishable.
  const firsts = new Map<string, number>();
  for (const s of people) firsts.set(s.first, (firsts.get(s.first) ?? 0) + 1);

  const nav = useRef<HTMLElement>(null);
  const [live, setLive] = useState<Live | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const swallowClick = useRef(false);
  useEffect(() => () => stopDrag.current?.(), []);

  const press = (e: PointerEvent, id: string) => {
    if (!onReorder || e.button !== 0 || e.pointerType === "touch" || !nav.current) return;
    stopDrag.current?.();
    const root = nav.current;
    const order = people.filter((s) => !s.unassigned).map((s) => s.id);
    const { pointerId, clientX: x0, clientY: y0 } = e;
    let items: { id: string; top: number; mid: number; bottom: number }[] | null = null;
    let span = { up: 0, down: 0 }; // how far the button may travel: it stays within the people, so the rail never grows
    let pitch = 0;
    let next: string[] | null = null;
    const html = document.documentElement.style;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const raw = ev.clientY - y0;
      if (!items) {
        if (Math.hypot(ev.clientX - x0, raw) < DRAG_PX) return;
        items = [...root.querySelectorAll<HTMLElement>("[data-speaker]")].map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.dataset.speaker!, top: r.top, mid: (r.top + r.bottom) / 2, bottom: r.bottom };
        });
        const me = items.find((it) => it.id === id);
        if (me) {
          span = { up: items[0]!.top - me.top, down: items.at(-1)!.bottom - me.bottom };
          const gap = items.length > 1 ? items[1]!.top - items[0]!.bottom : 0;
          pitch = me.bottom - me.top + gap;
        }
        html.userSelect = "none";
        html.cursor = "grabbing";
      }
      ev.preventDefault();
      const others = items.filter((it) => it.id !== id);
      const below = others.find((it) => ev.clientY < it.mid);
      next = moveBefore(order, id, below ? below.id : null);
      setLive({ id, dy: Math.min(Math.max(raw, span.up), span.down), order, next, pitch });
    };
    const done = (apply: boolean) => {
      const dragged = items !== null;
      stop();
      if (!dragged) return;
      swallowClick.current = true; // the click that ends a drag doesn't select
      setTimeout(() => (swallowClick.current = false), 0);
      if (apply && next) onReorder(next);
    };
    const up = (ev: PointerEvent) => ev.pointerId === pointerId && done(ev.type === "pointerup");
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !items) return;
      ev.preventDefault();
      ev.stopPropagation();
      done(false);
    };
    const blur = () => done(false); // switching apps mid-drag cancels it
    const stop = () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key, true);
      html.userSelect = "";
      html.cursor = "";
      stopDrag.current = null;
      setLive(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    stopDrag.current = stop;
  };

  /** Drag styling: the dragged button rides on the pointer; the people between where it was and where it lands slide
   * one place towards where it was, so the gap shows the landing place. */
  const dragStyle = (id: string) => {
    if (!live) return undefined;
    if (live.id === id) {
      return {
        transform: `translateY(${live.dy}px)`,
        position: "relative",
        zIndex: 1,
        boxShadow: "0 2px 10px var(--color-rule-soft)",
        background: "var(--color-selected-bg)",
        color: "var(--color-selected-fg)",
        cursor: "grabbing",
      };
    }
    const from = live.order.indexOf(live.id);
    const to = live.next ? live.next.indexOf(live.id) : from;
    const i = live.order.indexOf(id);
    const shift = from < to && i > from && i <= to ? -live.pitch : to < from && i >= to && i < from ? live.pitch : 0;
    const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    return { transform: shift ? `translateY(${shift}px)` : "", transition: calm ? "" : "transform 120ms ease" };
  };

  return (
    <nav
      ref={nav}
      aria-label="Speakers"
      class={`sf-rail sf-rail--${mode}`}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      <button
        type="button"
        class="sf-rail__item sf-rail__whole"
        aria-pressed={selected === null ? "true" : "false"}
        aria-label={full ? undefined : "Whole board"}
        title={full ? undefined : "Whole board"}
        onClick={() => onSelect(null)}
      >
        {full ? "Whole board" : <Icon name="board" size={22} />}
      </button>
      {full ? <div class="sf-rail__caps">Speaking order</div> : null}
      {full && shuffledAt ? (
        // Inline, like the drag styles: the entry CSS budget has no room for a rule (ux-spec §2.2).
        <div class="sf-rail__shuffled" style={SHUFFLED_STYLE} title={`Last shuffled ${shuffledText(shuffledAt)}`}>
          <span class="sr-only">Last shuffled </span>
          {shuffledText(shuffledAt)}
        </div>
      ) : null}
      {people.map((s) => {
        const pressed = selected === s.id ? "true" : "false";
        const cls = s.unassigned ? "sf-rail__item sf-rail__item--unassigned" : "sf-rail__item";
        const drag = s.unassigned || !onReorder ? {} : { "data-speaker": s.id, onPointerDown: (e: PointerEvent) => press(e, s.id), style: dragStyle(s.id) };
        if (full) {
          return (
            <button key={s.id} type="button" class={cls} aria-pressed={pressed} title={s.name} onClick={() => onSelect(s.id)} {...drag}>
              <span class="sf-rail__first">{(firsts.get(s.first) ?? 0) > 1 ? s.name : s.first}</span>{" "}
              <span class="sf-rail__count">{s.shown}</span>
            </button>
          );
        }
        return (
          <button
            key={s.id}
            type="button"
            class={cls}
            aria-pressed={pressed}
            aria-label={`${s.unassigned ? "Unas." : s.initials} ${s.shown} — ${s.name}`}
            title={s.name}
            onClick={() => onSelect(s.id)}
            {...drag}
          >
            <span class="sf-rail__initials">{s.unassigned ? "Unas." : s.initials}</span>{" "}
            <span class="sf-rail__count">{s.shown}</span>
          </button>
        );
      })}
      {full ? (
        <div class="sf-rail__hint">
          <span>↑ ↓ speaker</span> {onReorder ? <span>drag or ⌥↑ ⌥↓ reorder</span> : null} <span>← → standup</span> <span>B board ⇄ person</span> <span>G group by</span> <span>+ − zoom</span> <span>{`1–${standupCount} jump`}</span> <span>{findKeyLabel()} find</span>
        </div>
      ) : null}
    </nav>
  );
}
