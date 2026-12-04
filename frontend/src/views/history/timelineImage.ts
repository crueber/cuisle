// History "Save PNG" (ux-spec §17.7): the whole Timeline as one image, every row (not just what fits the window), with
// the person's name and the counts above it. Drawn on a canvas from the view model in the current theme's tokens (read
// from the computed CSS variables: no raw colours here), so it never depends on scrolling or screen capture. Part of
// History's lazy chunk.
import type { HistoryRow, PersonHistoryView } from "../../api/types";
import { axisLabels, dayMonth, fracOf, timelineColumns } from "../../layout/history";
import { hueOf } from "../../state/lanes";
import { countsText } from "./countsText";

/** Image geometry in CSS px (the canvas is drawn at 2× for sharpness). */
export const IMG = { pad: 32, nameH: 40, countsH: 30, gapH: 16, axisH: 30, groupH: 36, rowH: 30, bottom: 28 } as const;

const GROUPS: { outcome: string; label: string }[] = [
  { outcome: "open", label: "Still open" },
  { outcome: "done", label: "Done" },
  { outcome: "handed", label: "Handed off" },
];

export interface ImageLayout {
  width: number;
  height: number;
  axisY: number; // top of the axis row
  bodyY: number; // top of the first group
  groups: { label: string; count: number; y: number }[];
  rows: { row: HistoryRow; y: number }[];
}

/** Where everything goes: a pure function of the view and the image width (testable without a canvas). */
export function timelineImageLayout(v: PersonHistoryView, width: number): ImageLayout {
  const axisY = IMG.pad + IMG.nameH + IMG.countsH + IMG.gapH;
  const bodyY = axisY + IMG.axisH;
  let y = bodyY;
  const groups: ImageLayout["groups"] = [];
  const rows: ImageLayout["rows"] = [];
  for (const g of GROUPS) {
    const list = v.rows.filter((r) => r.outcome === g.outcome);
    if (list.length === 0) continue;
    groups.push({ label: g.label, count: list.length, y });
    y += IMG.groupH;
    for (const row of list) {
      rows.push({ row, y });
      y += IMG.rowH;
    }
  }
  return { width, height: y + IMG.bottom, axisY, bodyY, groups, rows };
}

/** The file name: "Iris Calloway – Quarter, 25 Aug – 23 Nov 2026" (all of Jira adds "(all of Jira)"). */
export function imageName(v: PersonHistoryView): string {
  const period = v.period.charAt(0).toUpperCase() + v.period.slice(1);
  return `${v.person.name} – ${period}, ${v.label}${v.scope === "site" ? " (all of Jira)" : ""}`;
}

type Tok = (name: string) => string;

function tokens(): Tok {
  const cs = getComputedStyle(document.documentElement);
  return (name) => cs.getPropertyValue(name).trim();
}

/** text shortened with "…" to fit maxW. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

function laneColor(tok: Tok, lane: string): string {
  const hue = hueOf(lane);
  if (hue) return tok(`--color-lane-x${hue}`);
  return tok(`--color-lane-${lane}`) || tok("--color-lane-todo");
}

/** The "someone else's" hatch, as on screen: done-history stripes over the surface colour. */
function hatch(ctx: CanvasRenderingContext2D, tok: Tok, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = tok("--color-lane-done-history");
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = tok("--color-surface");
  ctx.lineWidth = 2;
  for (let hx = x - h; hx < x + w + h; hx += 6) {
    ctx.beginPath();
    ctx.moveTo(hx, y + h);
    ctx.lineTo(hx + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

const chipOf = (r: HistoryRow) =>
  r.outcome === "open" ? `open ${r.openDays}d` : r.outcome === "done" ? `done ${dayMonth(r.doneAt)}` : `→ ${r.handedToInitials || "nobody"}`;

/** Draws the image and returns it as base64 PNG (no "data:" prefix). `width` is in CSS px (clamped to 1100..1800). */
export async function drawTimelinePng(v: PersonHistoryView, width: number, shadeWeekends: boolean): Promise<string> {
  await document.fonts.ready;
  const W = Math.round(Math.min(1800, Math.max(1100, width)));
  const L = timelineImageLayout(v, W);
  const scale = L.height * 2 <= 32_000 ? 2 : 1; // WebKit's canvas side limit
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = L.height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This window cannot draw images.");
  ctx.scale(scale, scale);
  const tok = tokens();
  const sans = tok("--font-family-sans") || "sans-serif";
  const mono = tok("--font-family-mono") || "monospace";
  const fg = tok("--color-fg");
  const muted = tok("--color-muted");

  ctx.fillStyle = tok("--color-bg");
  ctx.fillRect(0, 0, W, L.height);
  ctx.textBaseline = "middle";

  // name, counts, and the period on the right
  const x0 = IMG.pad;
  const inner = W - 2 * IMG.pad;
  ctx.fillStyle = fg;
  ctx.font = `700 30px ${sans}`;
  ctx.fillText(fit(ctx, v.person.name, inner * 0.6), x0, IMG.pad + IMG.nameH / 2);
  ctx.fillStyle = muted;
  ctx.font = `500 17px ${sans}`;
  ctx.fillText(countsText(v), x0, IMG.pad + IMG.nameH + IMG.countsH / 2);
  const period = `${v.label} · ${v.scope === "site" ? "all of Jira" : v.boardName || "board"}`;
  ctx.font = `600 16px ${sans}`;
  ctx.fillStyle = fg;
  ctx.textAlign = "right";
  ctx.fillText(period, W - IMG.pad, IMG.pad + IMG.nameH / 2);
  ctx.textAlign = "left";

  // columns, as on screen
  const keyChars = v.rows.reduce((m, r) => Math.max(m, r.key.length), 0);
  const cols = timelineColumns(inner, keyChars);
  const gap = 10;
  const iconX = x0 + 6;
  const keyX = iconX + 20 + gap;
  const titleX = keyX + cols.key + gap;
  const trackX = titleX + cols.title + gap;
  const chipR = x0 + inner - 6;
  const xAt = (ms: number) => trackX + fracOf(ms, v.fromMs, v.toMs) * cols.track;

  // axis row and rule
  // legend: a lane swatch for theirs, the hatch for someone else's
  const ly = L.axisY + IMG.axisH / 2;
  ctx.font = `500 12px ${sans}`;
  ctx.fillStyle = tok("--color-lane-prog");
  ctx.fillRect(x0 + 6, ly - 4, 16, 8);
  ctx.fillStyle = muted;
  ctx.fillText("theirs", x0 + 28, ly);
  const hx0 = x0 + 34 + ctx.measureText("theirs").width;
  hatch(ctx, tok, hx0, ly - 4, 16, 8);
  ctx.fillStyle = muted;
  ctx.fillText("someone else's", hx0 + 22, ly);
  const labelled = axisLabels(v.ticks, v.fromMs, v.toMs, cols.track);
  v.ticks.forEach((t, i) => {
    if (!labelled.has(i)) return;
    ctx.font = `${t.major ? 600 : 500} 12px ${sans}`;
    ctx.fillStyle = t.major ? fg : muted;
    ctx.fillText(t.label, xAt(t.at), L.axisY + IMG.axisH / 2);
  });
  ctx.fillStyle = tok("--color-rule-mid");
  ctx.fillRect(x0, L.bodyY - 1.5, inner, 1.5);

  // backdrop over the track: weekends, grid lines, today
  const bodyH = L.height - IMG.bottom - L.bodyY;
  const dayW = v.resolution === "day" ? cols.track / Math.max(1, v.ticks.length) : 0;
  for (const t of v.ticks) {
    if (shadeWeekends && t.weekend && dayW > 0) {
      ctx.fillStyle = tok("--color-weekend");
      ctx.fillRect(xAt(t.at), L.bodyY, dayW, bodyH);
    } else {
      ctx.fillStyle = tok(t.major ? "--color-rule-mid" : "--color-rule-soft");
      ctx.fillRect(xAt(t.at), L.bodyY, 1, bodyH);
    }
  }
  if (v.nowMs < v.toMs) {
    ctx.fillStyle = tok("--color-today");
    ctx.fillRect(xAt(v.nowMs) - 1, L.bodyY, 2, bodyH);
  }

  // groups
  for (const g of L.groups) {
    ctx.fillStyle = tok("--color-rule");
    ctx.fillRect(x0, g.y, inner, 3);
    ctx.font = `700 14px ${sans}`;
    ctx.fillStyle = fg;
    const head = g.label.toUpperCase().split("").join(String.fromCharCode(8202)); // hair spaces: the caps tracking
    ctx.fillText(head, x0, g.y + IMG.groupH / 2 + 1);
    const hw = ctx.measureText(head).width;
    ctx.font = `600 13px ${mono}`;
    ctx.fillStyle = muted;
    ctx.fillText(String(g.count), x0 + hw + 8, g.y + IMG.groupH / 2 + 1);
  }

  // rows
  const typeColour: Record<string, string> = { story: "--color-type-story", bug: "--color-type-bug", task: "--color-type-task", spike: "--color-type-spike" };
  for (const { row: r, y } of L.rows) {
    const mid = y + IMG.rowH / 2;
    ctx.fillStyle = tok("--color-rule-soft");
    ctx.fillRect(x0, y, inner, 1);
    // type: a small outlined square in the type's colour
    ctx.strokeStyle = tok(typeColour[r.type] ?? "--color-type-other");
    ctx.lineWidth = 2;
    ctx.strokeRect(iconX + 3, mid - 6, 12, 12);
    ctx.font = `600 13px ${mono}`;
    ctx.fillStyle = fg;
    ctx.fillText(r.key, keyX, mid);
    ctx.font = `600 15px ${sans}`;
    ctx.fillStyle = r.outcome === "done" ? tok("--color-done-fg") : fg;
    ctx.fillText(fit(ctx, r.summary, cols.title), titleX, mid);
    // the track
    const ty = mid - 6;
    for (const s of r.segments) {
      const a = xAt(s.from);
      const w = Math.max(1.5, xAt(s.to) - a);
      if (s.mine) {
        ctx.fillStyle = laneColor(tok, s.lane);
        ctx.fillRect(a, ty, w, 12);
      } else {
        hatch(ctx, tok, a, ty, w, 12);
        if (s.ownerInitials && w > 22) {
          ctx.font = `700 10px ${mono}`;
          ctx.fillStyle = muted;
          ctx.fillText(s.ownerInitials, a + 3, mid);
        }
      }
    }
    if (r.doneAt > 0 && r.doneAt >= v.fromMs) {
      ctx.fillStyle = fg;
      ctx.fillRect(xAt(r.doneAt) - 1, ty - 3, 3, 18);
    }
    // the chip, right-aligned
    const chip = chipOf(r);
    ctx.font = `600 12px ${mono}`;
    const cw = ctx.measureText(chip).width + 12;
    const cx = chipR - cw;
    if (r.outcome === "open") {
      ctx.fillStyle = tok("--color-tag-bg");
      ctx.fillRect(cx, mid - 10, cw, 20);
      ctx.fillStyle = tok("--color-tag-fg");
    } else {
      ctx.strokeStyle = tok(r.outcome === "done" ? "--color-lane-done" : "--color-chip-border");
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx, mid - 10, cw, 20);
      ctx.fillStyle = r.outcome === "done" ? fg : muted;
    }
    ctx.fillText(chip, cx + 6, mid);
  }

  const url = canvas.toDataURL("image/png");
  return url.slice(url.indexOf(",") + 1);
}
