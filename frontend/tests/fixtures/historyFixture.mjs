// Builds the mock's History fixtures (src/api/fixtures/history_*.json) from the Go goldens
// internal/app/testdata/history_iris_*.golden.json: the real stack's PersonHistoryView for Iris over the fake Jira with
// its archive (a year of finished work). Like ticketFixture.mjs, only the ids are mapped to the mock's:
//   local issue ids  +100       (golden 7 -> mock 107, as the mock's standup views number them)
//   account ids      "u-iris" -> "iris"
// Times are kept: the goldens' clock is the mock's calendar day (2026-11-23).
// Run from frontend/:  node tests/fixtures/historyFixture.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ID_OFFSET = 100;
const ACCOUNT_KEYS = new Set(["id", "handedTo", "other"]);

function walk(v, key) {
  if (Array.isArray(v)) return v.map((x) => walk(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
  if (key === "issueId" && typeof v === "number" && v > 0) return v + ID_OFFSET;
  if (ACCOUNT_KEYS.has(key) && typeof v === "string" && v.startsWith("u-")) return v.slice(2);
  return v;
}

export function mockHistoryFromGolden(golden) {
  return walk(golden, "");
}

const here = dirname(fileURLToPath(import.meta.url));
const goldenDir = resolve(here, "../../../internal/app/testdata");
const outDir = resolve(here, "../../src/api/fixtures");
for (const name of ["week", "month", "quarter", "year", "quarter_site"]) {
  const golden = JSON.parse(readFileSync(resolve(goldenDir, `history_iris_${name}.golden.json`), "utf8"));
  writeFileSync(resolve(outDir, `history_${name}.json`), `${JSON.stringify(mockHistoryFromGolden(golden), null, 2)}\n`);
}
