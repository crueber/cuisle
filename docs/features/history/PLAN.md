# History mode: plan (2026-12-03)

Status: **implemented** (2026-12-03), pending UAT on a real site. The specs now live in ux-spec §17, ADR 0017,
product-spec F16, architecture §3.2, data-model §2.9 and jira-sync §2.16; this file is the design record. Mockups: `design/mockups/history/` (mockup.html, shoot.mjs, PNGs
at 1440×900). Every open question is decided (§9).

> **Changed 2026-12-07 (ADR 0017 amendment):** History is **all of Jira only** and **Timeline only**. The board scope
> (§2.2), the Journal view (§3 B), the View and Scope toggles and the `V` key were removed. The sections below are kept as
> the original design record; where they mention a scope or the Journal, read the amendment and ux-spec §17 instead.

## 1. What it is

A second mode beside today's standup screen. You pick a person and a period (1 week, 1 month, 1 quarter, 1 year). You
see every ticket that was theirs in that period on a timeline: when it was in which lane, when it was done, and who else
had it. Every ticket opens the existing ticket modal.

- **Mode switcher (Decided).** The `CUISLE` wordmark goes. The top left is only the mode dropdown, showing the current
  mode in the wordmark's type (`SYNC UP ▾` or `HISTORY ▾`):
  - **SYNC UP**: today's standup screen, unchanged.
  - **HISTORY**: the new screen.

  Invariant 4 applies, so the dropdown is the shared `Combobox`, styled as the wordmark. Two options, type to filter.
  Configure's header keeps its own title.
- **Person.** Any speaker of the current standup, plus "anyone in this space" through the assignable-users search we
  already have (jira-sync §2.12).
- **Period.** A `Segmented` control: Week / Month / Quarter / Year. The period is rolling and ends today; `‹ ›` step one
  period earlier or later.
- **View (Decided): Timeline or Journal**, a `Segmented` toggle remembered per standup (§3). *Superseded 2026-12-07:
  Timeline only.*
- **Scope (Decided): `<board> board` or `All of Jira`**, a `Segmented` toggle (§2.2). *Superseded 2026-12-07: all of
  Jira only.*
- **Layout rules.** Nothing is hidden (invariant 1): rows tighten,
  then scroll with the more bar. Nothing scrolls sideways (invariant 16): the axis changes resolution with the period
  (days, days, weeks, months).
- **Tickets are clickable.** Click or Enter opens the ticket modal, and J/K step through the timeline's own order. The
  modal's writes stay the same.

## 2. Data: "synced like everything else, queried in full each time"

### 2.1 Which tickets count as "theirs" (Decided)
A ticket counts when the person was its **assignee at any time in the period**. JQL:
`assignee WAS "<accountId>" DURING ("<from>", "<to>")`. That covers tickets they finished, still have, handed on or
picked up. The timeline shows the parts of a ticket's life when someone else had it hatched, with that person's initials.

### 2.2 Scope (Decided: a toggle, the board by default; superseded 2026-12-07: always all of Jira)
- **Board (default):** `filter = {F} AND assignee WAS … {X}`. The standup's status→lane map colours the segments, and the
  tabs switch the board. Only these tickets are retrieved until the user switches scope.
- **All of Jira:** drops the board filter (`assignee WAS … DURING …` alone). It is fetched **only** after the user
  switches to it, never in the background or as a side effect of a board load. Statuses the board doesn't map fall
  back to their Jira status category (To Do / In Progress / Done). The scope is part of the fetch record, so the two
  results are kept apart and switching back shows the board's own fetch.

### 2.3 The fetch ("in full each time")
1. **Search in full, every time.** Every load runs the person and period search with no shortcut from local data:
   ids and `updated`, large pages, the same scan shape as jira-sync §2.8.
2. **Hydrate (Decided).** Hydrate every issue that is new or whose `updated` differs from the stored row.
   Hydration is the existing path: fields, bulk changelog (status, assignee, flag) and comments. Its cost is about one
   comment request per changed issue. A full refresh re-hydrates everything.
3. **Apply.** One transaction, the same as a sync:
   - Issue rows and their change rows are upserted; record tables never lose rows (ADR 0011).
   - A new scope record (migration `0011_history`) holds what this search returned:
     `history_fetch(id, standup_id, account_id, scope, period, from, to, fetched_at, status)` (scope `board` | `site`) and
     `history_fetch_issue(fetch_id, issue_id)`.
   - These issues are **not** standup members, so no `standup_issue` or span rows are written. They never show in a
     standup view, and `removed_at` (meaning "a member of no standup") is left alone for issues that are only here.
4. **Through the adapter.** This is a new `source.Source` call, `PersonHistory(ctx, PersonHistoryInput)`, or a new plan
   role `history`. JQL stays in `source/jira` and `sync` stays provider-neutral. Capabilities get
   `HasAssigneeHistoryQuery` so a future source without it can say so.
5. **Limiter.** Every request goes through the connection's limiter (invariant 15). The first page is interactive and
   the hydrate batches are bulk.
6. **Estimated requests:**
   - Year, about 150 tickets, first time: 1–2 searches, 3 hydrates, 1 changelog and about 150 comment requests. About
     20–40 s, with progress in the header.
   - Next time with nothing changed: 1–2 requests.
   - Week: a handful.

### 2.4 Network trigger (invariant 2 gains one line)
Every landing on a (person, period, offset, scope) runs the full search: opening History, picking a person, changing
period, stepping `‹ ›`, switching scope, or pressing Refresh / `R`. Each is an explicit user action, like a board pick.
- The stored result shows at once; the fetch replaces it when it lands.
- Quick key presses are debounced (about 300 ms), and a superseded fetch is cancelled. A reply that a newer request
  overtook is dropped (the `refreshSeq` pattern).
- The View toggle (Timeline / Journal) never fetches. Neither does the rail: it shows a person's count only when a
  stored fetch exists for them (otherwise no number).
- No timer and no polling. The request-log test covers it: opening History and stepping a period make exactly one
  search each (plus hydrates for changed issues), and toggling the view makes none.

### 2.5 Timezone
Jira reads absolute dates in JQL in the Jira user's profile timezone (jira-sync §2.8). The search uses relative days
(`-7d`, `-30d`, `-91d`, `-365d`) plus a day of margin. Go then filters exactly by local day.

## 3. Views (Decided: A and B behind a View toggle; C dropped; superseded 2026-12-07: A only)
Both share the mode dropdown, the people rail, Week/Month/Quarter/Year, `‹ ›`, the View and Scope toggles, Refresh and
the fetch status.

| View | What it is | Mockups |
|---|---|---|
| **Timeline** (A) | One row per ticket. A lane-coloured bar over the period, grouped Still open / Done / Handed off, with a done chip at the right. The parts when someone else had it are hatched. | `history-a-week-menu`, `history-a-year`, `history-a-month-site` (all of Jira) |
| **Journal** (B) | Newest first. One band per day (week, month), week (quarter) or month (year), with a card per event: Started, Finished, Handed to, From. Each card has a small life bar. | `history-b-week`, `history-b-year` |

## 4. Go (invariant 8: Go computes, TS lays out)
- `view.BuildPersonHistory(snapshot, person, from, to, asOf)` returns `PersonHistoryView`:
  - Rows: key, summary, type, outcome (`done` / `open` / `handed`), `doneAt`, segments `{lane, from, to, owner}`, and the
    handoff points.
  - The axis buckets for the period, the counts, the throughput buckets, `fetchedAt` and the fetch status.
  - It is built from `status_change` and `assignee_change` (exact), plus the lane map.
- **Service.** `HistoryService.Person(standupID, accountID, period, offset)` and `HistoryService.Fetch(...)`, with
  progress events like sync's. The F11 placeholders (`Range`, `ViewAsOf`, "the standup as of a date") stay as they are.
  They are a different future feature that shares the name.
- **Remembered state.** The last mode, person and period go in `standup_ui_state` (same migration).

## 5. Frontend
- **Route** `{view: "history", standupId, person, period, offset, display: "timeline" | "journal", scope: "board" | "site"}`. Keys:
  - `H` / `S`, or the mode switcher, change mode.
  - `W` `M` `Q` `Y` pick the period; `V` flips Timeline / Journal.
  - `[` `]` step earlier or later.
  - `↑` `↓` change person. `R` refreshes.
  - `?` and the rail footer list these keys.
- **Palette:** "History: <person>" and "Sync up" commands.
- **Modal.** `TicketModalHost` renders on the history route too. Its J/K list comes from the timeline's order.
- **Layout.** Pure functions in `layout/history.ts`: axis resolution, label fitting, the Timeline density ladder and the
  Journal's card columns. They get Vitest golden cases.
- **Lazy chunk.** The History screen is a lazy chunk; the entry chunk grows only by the mode switcher. **Budget blocker
  (question 4):**
  - Lazy JS is 17.26 of 20 KB, and History will be about 8–10 KB gz.
  - Lazy CSS is about 2.1 of 3 KB, and History needs about 2 KB.
  - Entry CSS is 17.74 of 18 KB, so History's CSS cannot go in the entry.
  - Proposed ADR 0014 amendment: lazy JS 30 KB and lazy CSS 6 KB. No new runtime dependency and no chart library.

## 6. Tests
- **Go:**
  - The adapter's JQL for each period.
  - The fake Jira learns `assignee WAS … DURING (…)`, and its fixture gets a year of history for one person.
  - Fetch and apply: no membership rows, `removed_at` untouched, idempotent.
  - View-builder goldens for week, month, quarter and year, with handoff and pickup cases.
  - The request-log trigger test.
- **Vitest:** layout functions, route and keys, the mode switcher, and the screen with mock data.
- **Playwright:**
  - Screenshots at 1920×1080 / 1440×900 / 1280×720 / 1024×640 for the chosen layout.
  - `no-sideways-scroll` and the window check for every period, both styles and Large text.
  - WebKit too.
  - Axe in both themes.
  - Open, then J/K in the modal.
- **Budgets:** `task size`, a bench for a year build (target < 5 ms for 300 tickets).

## 7. Docs and decisions
- product-spec gets F16; ux-spec gets §17 (the History screen and the mode switcher; §2.1 header change).
- architecture §3.2: methods and events. data-model: 0011. jira-sync: §2.16, the history query.
- ADR 0017 for the mode and the fetch-scope decision.
- AGENTS invariant 2 gets the new trigger, plus a §10 entry. testing.md.

## 8. Order of work (after the mockups are chosen)
1. ADR 0017 and the spec text (frozen contract: `PersonHistoryView`, service methods, route).
2. Migration 0011, the adapter query and the fake Jira, the fetch and apply, and Go goldens.
3. The view builder and service, then bindings.
4. Frontend: mode switcher, then route and keys, then the lazy History screen, then the modal on the history route.
5. Tests, budgets, WebKit, screenshots, docs. UAT against the real site (the `WAS … DURING` query and a year's request
   count).

## 9. Decisions (Chris, 2026-12-03)
- Views: Timeline (A) and Journal (B) behind a View toggle; C dropped.
- Header: the mode dropdown replaces the CUISLE wordmark.
- Tickets: the person was the assignee at any time in the period.
- Scope: a toggle, the standup's board by default; all of Jira only when switched to.
- Fetch: a full search on every load; hydrate new or changed issues.
- Budget: lazy JS 20 → 30 KB, lazy CSS 3 → 6 KB (ADR 0014 amendment).

## 10. Decisions (Chris, 2026-12-07)
- Scope: no board scope; History always searches all of Jira.
- Views: the Timeline only; the Journal is removed.
- Periods: rolling, ending today, with `‹ ›` stepping a whole period.
- People: the standup's speakers, plus anyone assignable in the space.
