// Width factors for the character-count estimates (tab widths, status section heads, the legend, key columns) under
// the active style (app setting `style`, ux-spec §9.4). They are 1 for the Cuisle style, whose estimates were tuned
// for IBM Plex. The Jira style draws sans text and data (keys, counts, axis) in Inter.
// - Sans text: Inter is about 15% wider than IBM Plex Sans Condensed, and up to 21% on some words.
// - Keys: up to about 1.05 times their character count in `ch` (proportional figures, as on Jira cards; Inter's tnum
//   would also widen spaces and hyphens in prose, so it is not used).
// Both factors err wide, so an estimate never lets text overflow its box (invariant 16: nothing scrolls sideways).
import { computed } from "@preact/signals";
import { settings } from "./app";

/** Multiplier for sans character-count estimates. */
export const sansWidth = computed(() => (settings.value.style === "jira" ? 1.22 : 1));
/** Multiplier for data (keys, counts, axis) character-count estimates and `ch` widths. */
export const dataWidth = computed(() => (settings.value.style === "jira" ? 1.15 : 1));

/** `n` data characters in `ch` units: exactly n for the Cuisle style, rounded up to 0.1ch otherwise. */
export function dataCh(n: number): number {
  return Math.ceil(n * dataWidth.value * 10) / 10;
}
