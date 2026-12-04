package app

// History mode (docs/features/history/PLAN.md; architecture §3.2 HistoryService). Person builds the screen from what is
// local, at once and offline; Fetch is the one NETWORK call, on an explicit trigger (invariant 2): landing on a person,
// period or scope, or Refresh.

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/cache"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/settings"
	"github.com/crueber/cuisle/internal/source"
	syncpkg "github.com/crueber/cuisle/internal/sync"
	"github.com/crueber/cuisle/internal/view"
)

// EvHistoryProgress carries view.HistoryProgress while a History search runs.
const EvHistoryProgress = "history:progress"

// historyArgs are validated History arguments.
type historyArgs struct {
	standupID      int64
	accountID      string
	period, scope  string
	offset         int
	fromDay, toDay string
	from, to, now  time.Time
}

func (d *Deps) historyArgs(standupID int64, accountID, period string, offset int, scope string) (historyArgs, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" || len(accountID) > 128 || accountID == model.UnassignedID {
		return historyArgs{}, apperr.Validationf("person", "Pick someone to show their history.")
	}
	if scope != view.ScopeBoard && scope != view.ScopeSite {
		return historyArgs{}, apperr.Validationf("scope", "The scope must be the board or all of Jira.")
	}
	now := d.viewTime()
	if _, ok := view.PeriodDays[period]; !ok {
		return historyArgs{}, apperr.Validationf("period", "The period must be a week, month, quarter or year.")
	}
	fromDay, toDay, from, to, ok := view.HistoryWindow(period, offset, now)
	if !ok {
		return historyArgs{}, apperr.Validationf("offset", "That period is too far back.")
	}
	return historyArgs{standupID: standupID, accountID: accountID, period: period, scope: scope, offset: offset,
		fromDay: fromDay, toDay: toDay, from: from, to: to, now: now}, nil
}

// historyView loads and builds the History view for a.
func (d *Deps) historyView(ctx context.Context, a historyArgs) (view.PersonHistoryView, error) {
	var snap model.PersonHistorySnapshot
	err := d.DB.ReadTx(ctx, func(tx *sql.Tx) error {
		cfg, err := settings.EffectiveTx(ctx, tx, a.standupID)
		if err != nil {
			return err
		}
		snap, err = cache.LoadPersonHistoryTx(ctx, tx, cfg, cache.HistoryQuery{
			StandupID: a.standupID, AccountID: a.accountID, Scope: a.scope, Period: a.period, Offset: a.offset,
			FromDay: a.fromDay, ToDay: a.toDay, From: a.from, To: a.to, Now: a.now,
		})
		return err
	})
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	if row, ok, err := d.connRow(ctx); err == nil && ok {
		snap.IssueURLPrefix = source.IssueURLPrefix(row.Source, row.BaseURL)
	}
	return view.BuildPersonHistory(snap), nil
}

// Person builds the History view for one person, rolling period and scope from what is stored locally: no network.
// fetch.fetchedAt is 0 when this exact period and scope was never searched (the screen then says it shows what is
// local). Errors: validation (person, period, offset, scope), not_found (standup).
func (s *HistoryService) Person(ctx context.Context, standupID int64, accountID, period string, offset int, scope string) (out view.PersonHistoryView, err error) {
	defer s.d.guard("Person", &err)
	a, err := s.d.historyArgs(standupID, accountID, period, offset, scope)
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	if _, err := s.d.loadLive(ctx, standupID); err != nil {
		return view.PersonHistoryView{}, err
	}
	return s.d.historyView(ctx, a)
}

// Fetch is a NETWORK call on an explicit trigger: the full History search for the person, period and scope (never
// trusting what is local), then the hydrate and apply of every issue that is new or changed (PLAN §2.3), then the
// rebuilt view. Board scope searches the standup's board and extra filter; site scope all of Jira. Emits
// history:progress while it runs, and ticket:updated / data:changed for re-hydrated issues that are live members.
// Cancelling the call (a newer landing superseded it) stops the requests; nothing is written then. Errors: validation,
// not_found, offline, auth_missing, auth_invalid, forbidden, rate_limited, filter_invalid.
func (s *HistoryService) Fetch(ctx context.Context, standupID int64, accountID, period string, offset int, scope string) (out view.PersonHistoryView, err error) {
	defer s.d.guard("Fetch", &err)
	d := s.d
	a, err := d.historyArgs(standupID, accountID, period, offset, scope)
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	st, err := d.loadLive(ctx, standupID)
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	src, row, err := d.requireSource(ctx, "Connect to Jira to load history.")
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	planner, ok := src.(source.HistoryPlanner)
	if !ok {
		return view.PersonHistoryView{}, apperr.New(apperr.Validation, "This source cannot search a person's history.")
	}
	in := source.HistoryPlanInput{AccountID: a.accountID, Site: a.scope == view.ScopeSite}
	in.FromDays, in.ToDays = view.HistoryFromDays(a.period, a.offset)
	if !in.Site {
		if st.BoardID == "" || st.BoardMeta["filterId"] == nil {
			return view.PersonHistoryView{}, apperr.New(apperr.Validation, "Sync this standup once before loading its history.")
		}
		in.Board = model.BoardConfig{Board: model.Board{ID: st.BoardID, Name: st.BoardName, Kind: st.BoardType, Meta: st.BoardMeta}}
		in.ExtraFilter = st.ExtraFilter
	}
	q, err := planner.PlanHistory(in)
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	releaseOp, ok := d.enterTicketOp() // never repopulate content while disconnecting
	if !ok {
		return view.PersonHistoryView{}, apperr.New(apperr.Conflict, "Cannot load history while disconnecting.")
	}
	defer releaseOp()
	progress := func(phase string, done, total int) {
		d.emit(EvHistoryProgress, view.HistoryProgress{StandupID: standupID, Person: a.accountID, Phase: phase, Done: done, Total: total})
	}
	fetched, err := d.Sync.FetchHistory(ctx, src, syncpkg.HistoryFetchInput{
		StandupID: standupID, ConnectionID: row.ID, AccountID: a.accountID, Scope: a.scope, Period: a.period,
		FromDay: a.fromDay, ToDay: a.toDay, Query: q,
	}, progress)
	if err != nil {
		if ctx.Err() != nil {
			return view.PersonHistoryView{}, ctx.Err()
		}
		d.noteNet(err)
		d.noteSourceError(ctx, row, err)
		return view.PersonHistoryView{}, apperr.From(err)
	}
	d.noteNet(nil)
	for _, ap := range fetched.Applied {
		if len(ap.Changed) > 0 || len(ap.StandupIDs) > 0 {
			d.emitIssueUpdated(ap, issueRef{ID: ap.IssueID, ConnectionID: row.ID, Key: ap.Key}, syncpkg.CauseSync)
		}
	}
	// The search is stored: build from it, and remember the count the rail shows for this person.
	bctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	v, err := d.historyView(bctx, a)
	if err != nil {
		return view.PersonHistoryView{}, err
	}
	if err := d.Sync.SetHistoryShown(bctx, fetched.FetchID, len(v.Rows)); err != nil {
		return view.PersonHistoryView{}, err
	}
	return v, nil
}
