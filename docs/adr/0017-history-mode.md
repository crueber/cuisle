# ADR 0017 — History mode: one person's tickets over a rolling period, searched in full on every landing

Status: Accepted (2026-12-03); amended 2026-12-07 (below). Plan and mockups: `docs/features/history/PLAN.md`, `design/mockups/history/`.

## Context
Chris wants to focus on one person and trace back their tickets for a week, a month, a quarter or a year, on a timeline
with clickable tickets. A standup sync only holds the board's current members and Done from the last 15 days, so most of
a person's year is not local. The data must be "synced like everything else", but each load must query Jira in full so
nothing missing locally is missed.

## Decision
1. **A second mode.** The `CUISLE` wordmark becomes the mode dropdown (the shared Combobox, invariant 4): **SYNC UP**
   (the standup screen) and **HISTORY**. Keys `H` and `S`; palette commands History and Sync up.
2. **Which tickets.** A ticket counts when the person was its assignee at some instant of the period while it was not
   done. Periods are rolling and end today (7, 30, 91, 365 days); `‹ ›` step whole periods back.
3. **Scope.** The standup's board (its filter, sub-query and extra filter) by default; **All of Jira** only when the user
   switches to it. Statuses the board does not map show by their Jira category.
4. **Fetch.** Every landing on a person, period, step or scope (and Refresh / `R`) runs the full search
   (`assignee WAS "<id>" DURING (startOfDay(-Nd), endOfDay([-Md])) AND (updated >= -Nd OR statusCategory != Done)`),
   then hydrates only the issues that are new or whose `updated` changed, through the normal hydrate and per-issue apply.
   This is a new explicit trigger in invariant 2. The View toggle and the rail never fetch.
5. **Storage.** History issues go into the record tables like any synced issue (never pruned) but never become standup
   members. Migration `0011_history` adds the scope record `history_fetch` / `history_fetch_issue` (operational, trimmed
   after 60 days) and the per-standup UI state (`history_person`, `history_period`, `history_view`, `history_scope`).
6. **Adapters.** `source.HistoryPlanner` is optional; the Jira adapter implements `PlanHistory`, and the core scans its
   query with role `history` (ids and `updated` only, never the dev field).
7. **Go computes, TS lays out.** `view.BuildPersonHistory` derives rows, segments (lane and owner), outcomes (open, done,
   handed), Journal events and buckets, and the axis ticks; the frontend sizes columns, thins labels and packs cards.
8. **Two views behind a toggle:** Timeline (one row per ticket) and Journal (events per day, week or month).
9. **Lazy chunk**, with the ADR 0014 amendment of the same day.

## Consequences
- The search over-returns on purpose (WAS also matches tickets finished long ago and still assigned); the builder's
  exact rule decides what shows. Absolute JQL dates are avoided (Jira's profile timezone).
- UAT on a real site: the `WAS … DURING` form on `/rest/api/3/search/jql`, the relative-date functions inside `DURING`,
  and whether an All-of-Jira search is accepted without a project bound. The fake Jira only proves our own parser.
- The F11 placeholders (`HistoryService.Range` / `ViewAsOf`, a standup "as of a date") remain a separate future feature.
- History shows no commit or PR marks (no dev-activity fetch for history issues).

## Amendment (2026-12-07): all of Jira only, Timeline only
Chris: the board scope isn't needed, History should always be all of Jira; and only the Timeline is wanted, the Journal
isn't worth anything to him. So decisions 3, 7 and 8 change:

- **3. Scope:** always all of Jira. `HistoryPlanInput` is the person and the days only (no board, sub-query or extra
  filter), `PlanHistory` emits the `assignee WAS …` clause alone, and `HistoryService.Person` / `Fetch` lose their scope
  argument. Fetch no longer needs the standup to have been synced once; the standup only gives the rail, lanes and
  status mapping.
- **7, 8. One view:** the Timeline. `PersonHistoryView` loses `journal`, `scope` and `boardName`; `HistoryBucket`,
  `HistoryEvent`, `HistoryJournal.tsx`, the View and Scope controls and the `V` key are gone.
- **Schema:** no new migration. `history_fetch.scope` stays (it is in the unique key); History writes and reads only
  `'site'`, so board rows stored by v0.8.0–0.8.2 are ignored (never the stored search, never a rail count) and age out
  with the 60-day trim. `standup_ui_state.history_view` / `history_scope` stay unread and unwritten.
- **Consequence:** every landing searches the whole site (before, the board was the default and the site search was
  opt-in). The UAT item about an All-of-Jira search without a project bound is now the main path.
