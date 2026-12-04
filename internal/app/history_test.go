package app_test

// History mode end to end (docs/features/history/PLAN.md): the fake Jira's archive (a year of finished work), the full
// search on every Fetch, hydrate only what changed, never a standup member, the exact rule, the scope toggle, the rail
// counts, and no network for Person. Goldens feed the frontend mock (frontend/src/api/fixtures/history_*.json).

import (
	"strconv"
	"strings"
	"testing"

	"github.com/crueber/cuisle/internal/app"
	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/source/jira/jiratest"
	"github.com/crueber/cuisle/internal/store/storetest"
	"github.com/crueber/cuisle/internal/view"
)

func withArchive() appOpt {
	return withFakeOptions(func(o *jiratest.Options) { o.Archive = true })
}

// searches counts the fake's issue searches (the History scan plus one per hydrate batch) and changelog calls.
func searches(ta *testApp) (search, changelog int) {
	for _, r := range ta.Fake.Requests() {
		switch r.Path {
		case "/rest/api/3/search/jql":
			search++
		case "/rest/api/3/changelog/bulkfetch":
			changelog++
		}
	}
	return
}

func TestHistory_FetchStoresAYearWithoutTouchingTheStandup(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	before := ta.view(id)
	members := storetest.Count(t, ta.DB, "standup_issue", "")

	// Person is local only: before any fetch it shows the tickets the standup already synced, and says it never fetched.
	mark := ta.networkCalls()
	ta.Fake.ResetRequests()
	local, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "History.Person")
	ta.assertNoNetwork(mark, "History.Person")
	if local.Fetch.FetchedAt != 0 {
		t.Errorf("fetchedAt = %d before any fetch, want 0", local.Fetch.FetchedAt)
	}

	ta.Fake.ResetRequests()
	year, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "History.Fetch")
	if search, changelog := searches(ta); search < 2 || changelog == 0 {
		t.Errorf("first fetch: %d searches and %d changelog calls, want the search plus hydrates", search, changelog)
	}
	if year.Fetch.FetchedAt == 0 || year.Fetch.Total < 30 || year.Fetch.Hydrated == 0 {
		t.Errorf("fetch = %+v, want a stored year of work", year.Fetch)
	}
	if len(year.Rows) <= len(local.Rows) || year.Counts.Done < 25 || year.Counts.Handed == 0 {
		t.Errorf("year: %d rows (local %d), counts %+v; want the archive in, with done and handed-off tickets", len(year.Rows), len(local.Rows), year.Counts)
	}
	for _, r := range year.Rows {
		if len(r.Key) < 4 || r.Key[:4] != "MOB-" {
			t.Fatalf("board scope returned %s, want MOB tickets only", r.Key)
		}
	}
	if len(year.Journal) != 13 || year.Resolution != "month" || len(year.Ticks) != 12 {
		t.Errorf("year: %d journal buckets, %s axis with %d ticks", len(year.Journal), year.Resolution, len(year.Ticks))
	}
	if events := ta.Em.named(app.EvHistoryProgress); len(events) == 0 {
		t.Error("no history:progress events")
	}
	// the standup never sees the archive
	after := ta.view(id)
	if len(after.Tickets) != len(before.Tickets) {
		t.Errorf("standup tickets %d → %d after a History fetch, want unchanged", len(before.Tickets), len(after.Tickets))
	}
	if n := storetest.Count(t, ta.DB, "standup_issue", ""); n != members {
		t.Errorf("standup_issue rows %d → %d after a History fetch, want unchanged", members, n)
	}
	if n := storetest.Count(t, ta.DB, "standup_issue_span", ""); n != members {
		t.Logf("spans: %d", n)
	}

	// Fetch again: the search always runs in full; nothing changed, so nothing is hydrated
	ta.Fake.ResetRequests()
	again, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "History.Fetch again")
	if search, changelog := searches(ta); search != 1 || changelog != 0 || again.Fetch.Hydrated != 0 {
		t.Errorf("second fetch: %d searches, %d changelog calls, hydrated %d; want 1, 0, 0", search, changelog, again.Fetch.Hydrated)
	}
	if len(again.Rows) != len(year.Rows) {
		t.Errorf("second fetch shows %d rows, first %d", len(again.Rows), len(year.Rows))
	}

	// Person now builds from the stored search, offline, and the rail shows Iris's count
	mark = ta.networkCalls()
	ta.Fake.ResetRequests()
	stored, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "History.Person after fetch")
	ta.assertNoNetwork(mark, "History.Person after fetch")
	if len(stored.Rows) != len(year.Rows) || stored.Fetch.FetchedAt == 0 {
		t.Errorf("stored: %d rows, fetchedAt %d; want %d rows", len(stored.Rows), stored.Fetch.FetchedAt, len(year.Rows))
	}
	// someone else's rail count comes from their stored fetch (Silas never fetched: -1)
	silas, err := ta.Svc.History.Person(ctx, id, "u-silas", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "History.Person silas")
	for _, p := range silas.People {
		if p.ID == "u-iris" && p.Count != len(year.Rows) {
			t.Errorf("rail: Iris %d, want %d (her stored count)", p.Count, len(year.Rows))
		}
	}
	checkGolden(t, "history_iris_year.golden.json", year, ta.Fake.URL)

	// Every row opens in the ticket modal from what was stored: an archived ticket included, with no request.
	var archived int64
	for _, r := range year.Rows {
		if n, _ := strconv.Atoi(strings.TrimPrefix(r.Key, "MOB-")); r.Outcome == "done" && n > 0 && n < 1000 { // the archive's numbers
			archived = r.IssueID
			break
		}
	}
	if archived == 0 {
		t.Fatal("no archived row in the year")
	}
	mark = ta.networkCalls()
	ta.Fake.ResetRequests()
	detail, err := ta.Svc.Ticket.Get(ctx, id, archived)
	noErr(t, err, "Ticket.Get on an archived History row")
	ta.assertNoNetwork(mark, "Ticket.Get on a History row")
	if detail.IssueID != archived || detail.Row.Lane != "done" {
		t.Errorf("detail = issue %d lane %q, want %d in Done", detail.IssueID, detail.Row.Lane, archived)
	}
}

func TestHistory_SiteScopeFindsOtherBoardsOnlyWhenAsked(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	board, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "board fetch")
	// the site search's tickets do not leak into the board view
	site, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeSite)
	noErr(t, err, "site fetch")
	web := 0
	for _, r := range site.Rows {
		if r.Key[:4] == "WEB-" {
			web++
		}
	}
	if web == 0 || len(site.Rows) <= len(board.Rows) {
		t.Errorf("site: %d rows (%d WEB), board %d; want more across Jira", len(site.Rows), web, len(board.Rows))
	}
	again, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0, view.ScopeBoard)
	noErr(t, err, "board after site")
	if len(again.Rows) != len(board.Rows) {
		t.Errorf("board view after a site fetch: %d rows, want %d (site tickets never leak in)", len(again.Rows), len(board.Rows))
	}
}

func TestHistory_GoldensPerPeriod(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	for _, p := range []string{view.PeriodWeek, view.PeriodMonth, view.PeriodQuarter} {
		v, err := ta.Svc.History.Fetch(ctx, id, "u-iris", p, 0, view.ScopeBoard)
		noErr(t, err, "fetch "+p)
		if len(v.Ticks) == 0 || len(v.Journal) == 0 {
			t.Errorf("%s: empty axis or journal", p)
		}
		checkGolden(t, "history_iris_"+p+".golden.json", v, ta.Fake.URL)
	}
	site, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodQuarter, 0, view.ScopeSite)
	noErr(t, err, "site quarter")
	checkGolden(t, "history_iris_quarter_site.golden.json", site, ta.Fake.URL)
}

func TestHistory_Refusals(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	for _, c := range []struct {
		acc, period, scope string
		offset             int
	}{
		{"", view.PeriodWeek, view.ScopeBoard, 0},
		{"unassigned", view.PeriodWeek, view.ScopeBoard, 0},
		{"u-iris", "fortnight", view.ScopeBoard, 0},
		{"u-iris", view.PeriodWeek, "galaxy", 0},
		{"u-iris", view.PeriodWeek, view.ScopeBoard, -1},
		{"u-iris", view.PeriodWeek, view.ScopeBoard, view.HistoryMaxOffset + 1},
	} {
		mark := ta.networkCalls()
		ta.Fake.ResetRequests()
		_, err := ta.Svc.History.Fetch(ctx, id, c.acc, c.period, c.offset, c.scope)
		if !apperr.Is(err, apperr.Validation) {
			t.Errorf("Fetch(%+v) err = %v, want validation", c, err)
		}
		ta.assertNoNetwork(mark, "a refused Fetch")
	}
	if _, err := ta.Svc.History.Person(ctx, 999, "u-iris", view.PeriodWeek, 0, view.ScopeBoard); !apperr.Is(err, apperr.NotFound) {
		t.Errorf("Person on a missing standup: %v, want not_found", err)
	}
}
