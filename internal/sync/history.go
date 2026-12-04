package sync

// History mode (docs/features/history/PLAN.md §2.3): one person's search over a period, run in full every time, then
// the same hydrate and per-issue apply as a sync for whatever is new or changed. The issues are stored like any synced
// issue (record tables, never pruned) but never become standup members; a scope record says what the search returned.

import (
	"context"
	"database/sql"

	"github.com/crueber/cuisle/internal/cache"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/settings"
	"github.com/crueber/cuisle/internal/source"
)

// HistoryFetchInput is one History search.
type HistoryFetchInput struct {
	StandupID, ConnectionID int64
	AccountID               string
	Scope, Period           string // board|site; week|month|quarter|year
	FromDay, ToDay          string // local YYYY-MM-DD, inclusive
	Query                   source.Query
}

// HistoryFetched is what a History search stored.
type HistoryFetched struct {
	FetchID    int64
	Total      int     // issues the search returned
	Hydrated   int     // of those, fetched in full (new or changed)
	IssueIDs   []int64 // local ids of every issue the search returned
	Applied    []IssueApplied
	StandupIDs []int64 // standups whose rev was bumped (a re-hydrated issue that is also a live member)
}

// FetchHistory scans in.Query in full (never trusting what is local), hydrates the issues that are new or whose updated
// differs from the stored row, and applies them in one write transaction with the scope record. progress gets phases
// search|issues|changelog|content|apply. Nothing is written when the scan or the hydrate fails.
func (o *Orchestrator) FetchHistory(ctx context.Context, src source.Source, in HistoryFetchInput, progress source.ProgressFunc) (HistoryFetched, error) {
	report := func(phase string, done, total int) {
		if progress != nil {
			progress(phase, done, total)
		}
	}
	report("search", 0, 0)
	// The search is what the user is waiting for: the limiter's interactive lane. The hydrate below (one comment request
	// per changed issue) is bulk, so a big year never starves other interactive calls (jira-sync §3.1).
	res, err := src.Scan(source.WithInteractive(ctx), in.Query)
	if err != nil {
		return HistoryFetched{}, err
	}
	ids := make([]string, 0, len(res.Items))
	seen := map[string]bool{}
	for _, it := range res.Items {
		if !seen[it.SourceID] {
			seen[it.SourceID] = true
			ids = append(ids, it.SourceID)
		}
	}
	report("search", len(ids), len(ids))
	stamps, err := cache.IssueStamps(ctx, o.opts.DB.R, in.ConnectionID, ids)
	if err != nil {
		return HistoryFetched{}, err
	}
	var toHydrate []string
	for _, it := range res.Items {
		st, ok := stamps[it.SourceID]
		if (!ok || st.UpdatedAt.UnixMilli() != it.UpdatedAt.UnixMilli()) && seen[it.SourceID] {
			toHydrate = append(toHydrate, it.SourceID)
			seen[it.SourceID] = false // once
		}
	}
	var details []model.IssueDetail
	if len(toHydrate) > 0 {
		report(source.PhaseIssues, 0, len(toHydrate))
		if details, err = src.Hydrate(ctx, toHydrate, report); err != nil {
			return HistoryFetched{}, err
		}
	}
	report("apply", 0, 1)
	out := HistoryFetched{Total: len(ids), Hydrated: len(details)}
	err = o.opts.DB.WriteTx(ctx, func(tx *sql.Tx) error {
		now := o.opts.Clock.Now()
		if err := applyDetailRefsTx(ctx, tx, in.ConnectionID, details, now); err != nil {
			return err
		}
		bump := map[int64]bool{}
		for _, d := range details {
			r, err := cache.ApplyIssueDetailTx(ctx, tx, in.ConnectionID, d, now)
			if err != nil {
				return err
			}
			if r.Status {
				if err := cache.DropTransitionCacheTx(ctx, tx, r.IssueID); err != nil {
					return err
				}
			}
			live, err := cache.LiveStandupIDsTx(ctx, tx, r.IssueID)
			if err != nil {
				return err
			}
			for _, id := range live {
				bump[id] = true
			}
			out.Applied = append(out.Applied, IssueApplied{
				IssueID: r.IssueID, Key: d.Key, StandupIDs: live, Changed: changedNames(r), StatusChanged: r.Status, Skipped: r.Skipped,
			})
		}
		for id := range bump {
			if _, err := settings.BumpRevTx(ctx, tx, id, now); err != nil {
				return err
			}
			out.StandupIDs = append(out.StandupIDs, id)
		}
		local, err := cache.IssueIDsBySourceTx(ctx, tx, in.ConnectionID, ids)
		if err != nil {
			return err
		}
		for _, sid := range ids {
			if id, ok := local[sid]; ok {
				out.IssueIDs = append(out.IssueIDs, id)
			}
		}
		out.FetchID, err = cache.SaveHistoryFetchTx(ctx, tx, cache.HistoryFetchSave{
			StandupID: in.StandupID, AccountID: in.AccountID, Scope: in.Scope, Period: in.Period,
			FromDay: in.FromDay, ToDay: in.ToDay, FetchedAt: now, Total: out.Total, Hydrated: out.Hydrated, IssueIDs: out.IssueIDs,
		})
		return err
	})
	if err != nil {
		return HistoryFetched{}, err
	}
	report("apply", 1, 1)
	return out, nil
}

// SetHistoryShown records the count the History view shows for a stored search (the rail).
func (o *Orchestrator) SetHistoryShown(ctx context.Context, fetchID int64, shown int) error {
	return o.opts.DB.WriteTx(ctx, func(tx *sql.Tx) error { return cache.SetHistoryShownTx(ctx, tx, fetchID, shown) })
}
