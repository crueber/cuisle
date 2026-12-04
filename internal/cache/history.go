package cache

// History mode (docs/features/history/PLAN.md §2): the loader of one person's candidate tickets, and the fetch record.

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"time"

	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/store"
)

// HistoryQuery names one History view: the standup, person, scope, period and the local days it covers.
type HistoryQuery struct {
	StandupID      int64
	AccountID      string
	Scope          string // board|site
	Period         string
	Offset         int
	FromDay, ToDay string    // local YYYY-MM-DD, inclusive
	From, To       time.Time // local midnight of FromDay, and of the day after ToDay
	Now            time.Time
}

// historyFetchTTL is how long a stored History search is kept (operational, like sync runs). The issues stay.
const historyFetchTTL = 60 * 24 * time.Hour

// LoadPersonHistoryTx reads the person's candidate tickets: every local issue of the standup's connection whose current
// assignee is the person or whose assignee history names them, created before the period ends. In board scope only
// issues that were ever members of the standup, or that a board-scope History search of this standup returned, are
// candidates (a site search or a palette fetch never leaks into the board view). The builder applies the exact rule.
func LoadPersonHistoryTx(ctx context.Context, tx *sql.Tx, cfg model.EffectiveConfig, q HistoryQuery) (model.PersonHistorySnapshot, error) {
	snap := model.PersonHistorySnapshot{
		StandupID: cfg.StandupID, Config: cfg, AccountID: q.AccountID, Scope: q.Scope, Period: q.Period, Offset: q.Offset,
		FromDay: q.FromDay, ToDay: q.ToDay, From: q.From, To: q.To, Now: q.Now,
		Issues: []model.HistoryIssue{}, People: map[string]model.Person{}, Statuses: map[string]model.Status{}, Shown: map[string]int{},
	}
	var connNull sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT connection_id FROM standup WHERE id = ?`, cfg.StandupID).Scan(&connNull)
	if errors.Is(err, sql.ErrNoRows) {
		return snap, apperr.New(apperr.NotFound, "This standup no longer exists.")
	}
	if err != nil {
		return snap, dbErr(err, "The standup could not be read.")
	}
	connID := connNull.Int64

	// the stored search for exactly this view, and the rail's counts for the same days
	var fetchID int64
	var fetchedAt int64
	err = tx.QueryRowContext(ctx, `
		SELECT id, fetched_at, total, hydrated, shown FROM history_fetch
		 WHERE standup_id = ? AND account_id = ? AND scope = ? AND period = ? AND from_day = ? AND to_day = ?`,
		cfg.StandupID, q.AccountID, q.Scope, q.Period, q.FromDay, q.ToDay).
		Scan(&fetchID, &fetchedAt, &snap.Fetch.Total, &snap.Fetch.Hydrated, &snap.Fetch.Shown)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return snap, dbErr(err, "The history could not be read.")
	}
	if fetchedAt > 0 {
		snap.Fetch.FetchedAt = store.FromMs(fetchedAt)
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT account_id, shown FROM history_fetch
		 WHERE standup_id = ? AND scope = ? AND period = ? AND from_day = ? AND to_day = ?`,
		cfg.StandupID, q.Scope, q.Period, q.FromDay, q.ToDay)
	if err != nil {
		return snap, dbErr(err, "The history could not be read.")
	}
	for rows.Next() {
		var acc string
		var n int
		if err := rows.Scan(&acc, &n); err != nil {
			rows.Close()
			return snap, dbErr(err, "The history could not be read.")
		}
		snap.Shown[acc] = n
	}
	rows.Close()

	// candidates
	scopeClause := ``
	args := []any{connID, q.AccountID, q.AccountID, q.AccountID, fetchID, store.Ms(q.To)}
	if q.Scope == "board" {
		scopeClause = `
		   AND (EXISTS (SELECT 1 FROM standup_issue_span s WHERE s.standup_id = ? AND s.issue_id = i.id)
		     OR EXISTS (SELECT 1 FROM history_fetch_issue fi JOIN history_fetch f ON f.id = fi.fetch_id
		                 WHERE f.standup_id = ? AND f.scope = 'board' AND fi.issue_id = i.id))`
		args = append(args, cfg.StandupID, cfg.StandupID)
	}
	rows, err = tx.QueryContext(ctx, `
		SELECT i.id, i.source_id, i.key, i.summary, i.space_id, i.issue_type_id, i.status_id, i.assignee_account_id,
		       i.created_at, i.updated_at, i.resolved_at, COALESCE(t.kind, '')
		  FROM issue i
		  LEFT JOIN issue_type t ON t.connection_id = i.connection_id AND t.id = i.issue_type_id
		 WHERE i.connection_id = ?
		   AND (i.assignee_account_id = ?
		     OR i.id IN (SELECT issue_id FROM assignee_change WHERE to_account_id = ?
		                 UNION SELECT issue_id FROM assignee_change WHERE from_account_id = ?
		                 UNION SELECT issue_id FROM history_fetch_issue WHERE fetch_id = ?))
		   AND i.created_at < ?`+scopeClause+`
		 ORDER BY i.id`, args...)
	if err != nil {
		return snap, dbErr(err, "The history could not be read.")
	}
	byID := map[int64]int{}
	for rows.Next() {
		var h model.HistoryIssue
		var assignee sql.NullString
		var created, updated int64
		var resolved sql.NullInt64
		if err := rows.Scan(&h.LocalID, &h.Issue.SourceID, &h.Issue.Key, &h.Issue.Summary, &h.Issue.SpaceID, &h.Issue.TypeID,
			&h.Issue.StatusID, &assignee, &created, &updated, &resolved, &h.TypeKind); err != nil {
			rows.Close()
			return snap, dbErr(err, "The history could not be read.")
		}
		h.Issue.AssigneeID = assignee.String
		h.Issue.CreatedAt, h.Issue.UpdatedAt = store.FromMs(created), store.FromMs(updated)
		if resolved.Valid {
			h.Issue.ResolvedAt = store.FromMs(resolved.Int64)
		}
		byID[h.LocalID] = len(snap.Issues)
		snap.Issues = append(snap.Issues, h)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return snap, dbErr(err, "The history could not be read.")
	}
	rows.Close()

	ids := make([]any, 0, len(snap.Issues))
	for _, h := range snap.Issues {
		ids = append(ids, h.LocalID)
	}
	people := map[string]bool{q.AccountID: true}
	for _, sp := range cfg.Speakers {
		people[sp.AccountID] = true
	}
	for start := 0; start < len(ids); start += 500 {
		chunk := ids[start:min(start+500, len(ids))]
		if err := loadHistoryChangesTx(ctx, tx, chunk, snap.Issues, byID, people); err != nil {
			return snap, err
		}
	}
	for _, h := range snap.Issues {
		if h.Issue.AssigneeID != "" {
			people[h.Issue.AssigneeID] = true
		}
	}
	if snap.People, err = loadPeopleByID(ctx, tx, connID, people); err != nil {
		return snap, err
	}
	if snap.Statuses, err = loadStatuses(ctx, tx, connID, cfg.StandupID); err != nil {
		return snap, err
	}
	return snap, nil
}

// loadHistoryChangesTx reads the status and assignee changes of one chunk of issues, oldest first, and notes every
// account they name.
func loadHistoryChangesTx(ctx context.Context, tx *sql.Tx, chunk []any, issues []model.HistoryIssue, byID map[int64]int, people map[string]bool) error {
	ph := placeholders(len(chunk))
	rows, err := tx.QueryContext(ctx, `
		SELECT issue_id, history_id, changed_at, from_status_id, to_status_id FROM status_change
		 WHERE issue_id IN (`+ph+`) ORDER BY issue_id, changed_at, history_id`, chunk...)
	if err != nil {
		return dbErr(err, "The status history could not be read.")
	}
	for rows.Next() {
		var id, at int64
		var c model.StatusChange
		if err := rows.Scan(&id, &c.ID, &at, &c.From, &c.To); err != nil {
			rows.Close()
			return dbErr(err, "The status history could not be read.")
		}
		c.At = store.FromMs(at)
		issues[byID[id]].Status = append(issues[byID[id]].Status, c)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return dbErr(err, "The status history could not be read.")
	}
	rows.Close()
	rows, err = tx.QueryContext(ctx, `
		SELECT issue_id, history_id, changed_at, from_account_id, to_account_id FROM assignee_change
		 WHERE issue_id IN (`+ph+`) ORDER BY issue_id, changed_at, history_id`, chunk...)
	if err != nil {
		return dbErr(err, "The assignee history could not be read.")
	}
	defer rows.Close()
	for rows.Next() {
		var id, at int64
		var from, to sql.NullString
		if err := rows.Scan(&id, new(string), &at, &from, &to); err != nil {
			return dbErr(err, "The assignee history could not be read.")
		}
		c := model.AssigneeChange{At: store.FromMs(at), From: from.String, To: to.String}
		issues[byID[id]].Assignee = append(issues[byID[id]].Assignee, c)
		people[c.From], people[c.To] = true, true
	}
	if err := rows.Err(); err != nil {
		return dbErr(err, "The assignee history could not be read.")
	}
	return nil
}

// loadPeopleByID reads the named people of a connection ("" is skipped).
func loadPeopleByID(ctx context.Context, tx *sql.Tx, connID int64, ids map[string]bool) (map[string]model.Person, error) {
	out := map[string]model.Person{}
	list := make([]any, 0, len(ids))
	for id := range ids {
		if id != "" {
			list = append(list, id)
		}
	}
	sort.Slice(list, func(a, b int) bool { return list[a].(string) < list[b].(string) })
	for start := 0; start < len(list); start += 500 {
		chunk := list[start:min(start+500, len(list))]
		rows, err := tx.QueryContext(ctx, `
			SELECT account_id, display_name, active, COALESCE(account_type, 'user') FROM person
			 WHERE connection_id = ? AND account_id IN (`+placeholders(len(chunk))+`)`, append([]any{connID}, chunk...)...)
		if err != nil {
			return nil, dbErr(err, "The people could not be read.")
		}
		for rows.Next() {
			var p model.Person
			var active int
			if err := rows.Scan(&p.AccountID, &p.DisplayName, &active, &p.Kind); err != nil {
				rows.Close()
				return nil, dbErr(err, "The people could not be read.")
			}
			p.Active = active != 0
			out[p.AccountID] = p
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, dbErr(err, "The people could not be read.")
		}
		rows.Close()
	}
	return out, nil
}

// HistoryFetchSave is one finished History search: what it was for, and the local ids of every issue it returned.
type HistoryFetchSave struct {
	StandupID       int64
	AccountID       string
	Scope, Period   string
	FromDay, ToDay  string
	FetchedAt       time.Time
	Total, Hydrated int
	IssueIDs        []int64
}

// SaveHistoryFetchTx replaces the stored search for the same standup, person, scope, period and days, and trims stored
// searches older than 60 days (operational rows only; the issues and their history are kept). Returns the fetch id.
func SaveHistoryFetchTx(ctx context.Context, tx *sql.Tx, s HistoryFetchSave) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, `
		INSERT INTO history_fetch (standup_id, account_id, scope, period, from_day, to_day, fetched_at, total, hydrated, shown)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
		ON CONFLICT (standup_id, account_id, scope, period, from_day, to_day)
		DO UPDATE SET fetched_at = excluded.fetched_at, total = excluded.total, hydrated = excluded.hydrated
		RETURNING id`,
		s.StandupID, s.AccountID, s.Scope, s.Period, s.FromDay, s.ToDay, store.Ms(s.FetchedAt), s.Total, s.Hydrated).Scan(&id)
	if err != nil {
		return 0, dbErr(err, "The history could not be saved.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM history_fetch_issue WHERE fetch_id = ?`, id); err != nil {
		return 0, dbErr(err, "The history could not be saved.")
	}
	ids := append([]int64(nil), s.IssueIDs...)
	sort.Slice(ids, func(a, b int) bool { return ids[a] < ids[b] })
	for i, issueID := range ids {
		if i > 0 && ids[i-1] == issueID {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO history_fetch_issue (fetch_id, issue_id) VALUES (?, ?)`, id, issueID); err != nil {
			return 0, dbErr(err, "The history could not be saved.")
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM history_fetch WHERE fetched_at < ?`, store.Ms(s.FetchedAt.Add(-historyFetchTTL))); err != nil {
		return 0, dbErr(err, "The history could not be saved.")
	}
	return id, nil
}

// SetHistoryShownTx records how many tickets the History view shows for a stored search (the rail's count).
func SetHistoryShownTx(ctx context.Context, tx *sql.Tx, fetchID int64, shown int) error {
	if _, err := tx.ExecContext(ctx, `UPDATE history_fetch SET shown = ? WHERE id = ?`, shown, fetchID); err != nil {
		return dbErr(err, "The history could not be saved.")
	}
	return nil
}

// IssueIDsBySourceTx maps source ids to local issue ids for one connection (unknown ids are left out).
func IssueIDsBySourceTx(ctx context.Context, tx *sql.Tx, connID int64, sourceIDs []string) (map[string]int64, error) {
	out := map[string]int64{}
	for start := 0; start < len(sourceIDs); start += 500 {
		chunk := sourceIDs[start:min(start+500, len(sourceIDs))]
		args := []any{connID}
		for _, s := range chunk {
			args = append(args, s)
		}
		rows, err := tx.QueryContext(ctx, `SELECT source_id, id FROM issue WHERE connection_id = ? AND source_id IN (`+placeholders(len(chunk))+`)`, args...)
		if err != nil {
			return nil, dbErr(err, "The tickets could not be read.")
		}
		for rows.Next() {
			var sid string
			var id int64
			if err := rows.Scan(&sid, &id); err != nil {
				rows.Close()
				return nil, dbErr(err, "The tickets could not be read.")
			}
			out[sid] = id
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, dbErr(err, "The tickets could not be read.")
		}
		rows.Close()
	}
	return out, nil
}
