package app_test

// History mode end to end (docs/features/history/PLAN.md): the fake Jira's archive (a year of finished work), the full
// search across all of Jira on every Fetch, hydrate only what changed, never a standup member, the exact rule, the rail
// counts, retired board-scope rows ignored, and no network for Person. Goldens feed the frontend mock (frontend/src/api/fixtures/history_*.json).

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
	local, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0)
	noErr(t, err, "History.Person")
	ta.assertNoNetwork(mark, "History.Person")
	if local.Fetch.FetchedAt != 0 {
		t.Errorf("fetchedAt = %d before any fetch, want 0", local.Fetch.FetchedAt)
	}

	ta.Fake.ResetRequests()
	year, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0)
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
	// all of Jira: tickets from other projects than the standup's board count too
	web := 0
	for _, r := range year.Rows {
		if strings.HasPrefix(r.Key, "WEB-") {
			web++
		}
	}
	if web == 0 {
		t.Error("year: no WEB tickets, want the search across all of Jira")
	}
	if year.Resolution != "month" || len(year.Ticks) != 12 {
		t.Errorf("year: %s axis with %d ticks", year.Resolution, len(year.Ticks))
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
	again, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0)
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
	stored, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0)
	noErr(t, err, "History.Person after fetch")
	ta.assertNoNetwork(mark, "History.Person after fetch")
	if len(stored.Rows) != len(year.Rows) || stored.Fetch.FetchedAt == 0 {
		t.Errorf("stored: %d rows, fetchedAt %d; want %d rows", len(stored.Rows), stored.Fetch.FetchedAt, len(year.Rows))
	}
	// someone else's rail count comes from their stored fetch (Silas never fetched: -1)
	silas, err := ta.Svc.History.Person(ctx, id, "u-silas", view.PeriodYear, 0)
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

// v0.8.0–0.8.2 could search just the standup's board (history_fetch.scope 'board'). Those rows stay in the database
// but never show: not as the stored search, not as a rail count, and a new search for the same days still saves.
func TestHistory_IgnoresRetiredBoardScopeRows(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	site, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0)
	noErr(t, err, "fetch")
	storetest.Exec(t, ta.DB, `INSERT INTO history_fetch (standup_id, account_id, scope, period, from_day, to_day, fetched_at, total, hydrated, shown)
		SELECT standup_id, account_id, 'board', period, from_day, to_day, fetched_at, 999, 0, 999 FROM history_fetch`)
	storetest.Exec(t, ta.DB, `INSERT INTO history_fetch (standup_id, account_id, scope, period, from_day, to_day, fetched_at, total, hydrated, shown)
		SELECT standup_id, 'u-silas', 'board', period, from_day, to_day, fetched_at, 999, 0, 999 FROM history_fetch WHERE scope = 'site'`)
	got, err := ta.Svc.History.Person(ctx, id, "u-iris", view.PeriodYear, 0)
	noErr(t, err, "Person")
	if got.Fetch.Total != site.Fetch.Total || len(got.Rows) != len(site.Rows) {
		t.Errorf("stored search: total %d, %d rows; want %d, %d (the board row ignored)", got.Fetch.Total, len(got.Rows), site.Fetch.Total, len(site.Rows))
	}
	for _, p := range got.People {
		if p.ID == "u-silas" && p.Count != -1 {
			t.Errorf("rail: Silas %d from a board row, want -1 (never fetched)", p.Count)
		}
	}
	again, err := ta.Svc.History.Fetch(ctx, id, "u-iris", view.PeriodYear, 0)
	noErr(t, err, "fetch again")
	if again.Fetch.Total != site.Fetch.Total {
		t.Errorf("fetch again: total %d, want %d", again.Fetch.Total, site.Fetch.Total)
	}
}

func TestHistory_GoldensPerPeriod(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	for _, p := range []string{view.PeriodWeek, view.PeriodMonth, view.PeriodQuarter} {
		v, err := ta.Svc.History.Fetch(ctx, id, "u-iris", p, 0)
		noErr(t, err, "fetch "+p)
		if len(v.Ticks) == 0 {
			t.Errorf("%s: empty axis", p)
		}
		checkGolden(t, "history_iris_"+p+".golden.json", v, ta.Fake.URL)
	}
}

func TestHistory_Refusals(t *testing.T) {
	ta := newTestApp(t, withArchive())
	id := ta.scrumStandup()
	for _, c := range []struct {
		acc, period string
		offset      int
	}{
		{"", view.PeriodWeek, 0},
		{"unassigned", view.PeriodWeek, 0},
		{"u-iris", "fortnight", 0},
		{"u-iris", view.PeriodWeek, -1},
		{"u-iris", view.PeriodWeek, view.HistoryMaxOffset + 1},
	} {
		mark := ta.networkCalls()
		ta.Fake.ResetRequests()
		_, err := ta.Svc.History.Fetch(ctx, id, c.acc, c.period, c.offset)
		if !apperr.Is(err, apperr.Validation) {
			t.Errorf("Fetch(%+v) err = %v, want validation", c, err)
		}
		ta.assertNoNetwork(mark, "a refused Fetch")
	}
	if _, err := ta.Svc.History.Person(ctx, 999, "u-iris", view.PeriodWeek, 0); !apperr.Is(err, apperr.NotFound) {
		t.Errorf("Person on a missing standup: %v, want not_found", err)
	}
}
