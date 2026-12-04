-- 0011: History mode (docs/features/history/PLAN.md §2.3; data-model.md §2.9). A History search finds one person's
-- tickets over a rolling period; its issues go into the record tables like any synced issue, and this scope record says
-- which issues the last search returned. History issues are never standup members: no standup_issue or span rows.
-- Forward-only, additive: two new operational tables and four per-standup UI-state columns; no record row touched.
--
-- history_fetch is operational: one row per (standup, person, scope, period, from, to), replaced on every fetch, and
-- trimmed when older than 60 days (the issue rows and their history stay, as for every synced issue).
CREATE TABLE history_fetch (
  id         INTEGER PRIMARY KEY,
  standup_id INTEGER NOT NULL REFERENCES standup(id) ON DELETE CASCADE,
  account_id TEXT    NOT NULL,
  scope      TEXT    NOT NULL CHECK (scope IN ('board','site')),
  period     TEXT    NOT NULL CHECK (period IN ('week','month','quarter','year')),
  from_day   TEXT    NOT NULL,                 -- local YYYY-MM-DD, inclusive
  to_day     TEXT    NOT NULL,                 -- local YYYY-MM-DD, inclusive
  fetched_at INTEGER NOT NULL,
  total      INTEGER NOT NULL DEFAULT 0,       -- issues the search returned
  hydrated   INTEGER NOT NULL DEFAULT 0,       -- of those, fetched in full (new or changed)
  shown      INTEGER NOT NULL DEFAULT 0,       -- tickets the History view shows for it (the rail's count)
  UNIQUE (standup_id, account_id, scope, period, from_day, to_day)
) STRICT;
CREATE INDEX history_fetch_time ON history_fetch(fetched_at);

CREATE TABLE history_fetch_issue (
  fetch_id INTEGER NOT NULL REFERENCES history_fetch(id) ON DELETE CASCADE,
  issue_id INTEGER NOT NULL REFERENCES issue(id) ON DELETE CASCADE,
  PRIMARY KEY (fetch_id, issue_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX history_fetch_issue_issue ON history_fetch_issue(issue_id);

-- What History shows for a standup when you come back to it (written at once as UI state, like board_group).
ALTER TABLE standup_ui_state ADD COLUMN history_person  TEXT;
ALTER TABLE standup_ui_state ADD COLUMN history_period  TEXT NOT NULL DEFAULT 'month' CHECK (history_period IN ('week','month','quarter','year'));
ALTER TABLE standup_ui_state ADD COLUMN history_view    TEXT NOT NULL DEFAULT 'timeline' CHECK (history_view IN ('timeline','journal'));
ALTER TABLE standup_ui_state ADD COLUMN history_scope   TEXT NOT NULL DEFAULT 'board' CHECK (history_scope IN ('board','site'));

-- The candidate lookup ("every ticket this person was ever assigned") reads assignee history by account.
CREATE INDEX assignee_change_to   ON assignee_change(to_account_id);
CREATE INDEX assignee_change_from ON assignee_change(from_account_id);
