import type { PersonHistoryView } from "../../api/types";

/** The title's counts: "71 tickets · 50 done · 14 still open · 7 handed off" (zero parts left out). */
export function countsText(v: PersonHistoryView): string {
  const c = v.counts;
  const parts = [`${c.tickets} ${c.tickets === 1 ? "ticket" : "tickets"}`];
  if (c.done) parts.push(`${c.done} done`);
  if (c.open) parts.push(`${c.open} still open`);
  if (c.handed) parts.push(`${c.handed} handed off`);
  return parts.join(" · ");
}
