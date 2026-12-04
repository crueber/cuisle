package jiratest

// History mode (docs/features/history/PLAN.md §2): the fake's `assignee WAS "<id>" DURING (startOfDay(-Nd), endOfDay(-Md))`
// and ORDER BY updated, and the opt-in archive (Options.Archive) that standup queries never see.

import (
	"testing"
	"time"
)

// wasDataset: Now is 2030-06-15 12:00 UTC. A-1 was u-a's from day -10 to day -3, then u-b's; A-2 has always been
// u-a's (no assignee change at all); A-3 was u-b's, created on day -40 and done on day -30.
func wasDataset() *Dataset {
	now := time.Date(2030, 6, 15, 12, 0, 0, 0, time.UTC)
	day := func(ago int) time.Time { return now.AddDate(0, 0, -ago) }
	return &Dataset{
		Now: now, Loc: time.UTC,
		Issues: []*DSIssue{
			{ID: "1", Key: "A-1", Created: day(10), Updated: day(3), Assignee: "u-b", Changelog: []DSChange{
				{ID: "c1", At: day(10), FieldID: "assignee", To: "u-a"},
				{ID: "c2", At: day(3), FieldID: "assignee", From: "u-a", To: "u-b"},
			}},
			{ID: "2", Key: "A-2", Created: day(20), Updated: day(1), Assignee: "u-a"},
			{ID: "3", Key: "A-3", Created: day(40), Updated: day(30), Assignee: "u-b", Changelog: []DSChange{
				{ID: "c3", At: day(40), FieldID: "assignee", To: "u-b"},
			}},
		},
	}
}

func TestJQLMatch_AssigneeWasDuring(t *testing.T) {
	defer guard(t)
	ds := wasDataset()
	for _, c := range []struct {
		jql  string
		want []string
	}{
		{`assignee WAS "u-a" DURING (startOfDay(-6d), endOfDay())`, []string{"A-1", "A-2"}},             // A-1 until day -3
		{`assignee WAS "u-a" DURING (startOfDay(-2d), endOfDay())`, []string{"A-2"}},                    // A-1 left u-a on day -3
		{`assignee WAS "u-b" DURING (startOfDay(-6d), endOfDay())`, []string{"A-1", "A-3"}},             // A-3 is still u-b's though done long ago: WAS matches it
		{`assignee WAS "u-b" DURING (startOfDay(-6d), endOfDay()) AND updated >= -7d`, []string{"A-1"}}, // so History adds updated >= -Nd
		{`assignee WAS "u-b" DURING (startOfDay(-50d), endOfDay(-35d))`, []string{"A-3"}},               // a past window
		{`assignee WAS "u-a" DURING (startOfDay(-50d), endOfDay(-25d))`, nil},                           // neither A-1 nor A-2 existed yet
		{`assignee was "u-a"`, []string{"A-1", "A-2"}},                                                  // ever, keywords any case
		{`assignee WAS "u-c" DURING (startOfDay(-365d), endOfDay())`, nil},                              // nobody
	} {
		sub(t, c.jql, func(t *testing.T) {
			q, err := ParseJQL(c.jql)
			if err != nil {
				t.Fatalf("ParseJQL: %v", err)
			}
			if got := matchKeys(t, ds, q); !equalStrings(got, c.want) {
				t.Errorf("matches = %v, want %v", got, c.want)
			}
		})
	}
}

func TestParseJQL_HistoryShapesAndOrderByUpdated(t *testing.T) {
	defer guard(t)
	q, err := ParseJQL(`filter = 9001 AND assignee WAS "u-a" DURING (startOfDay(-8d), endOfDay()) ORDER BY updated DESC`)
	if err != nil {
		t.Fatalf("ParseJQL: %v", err)
	}
	if !q.OrderByUpdated || !q.Desc || q.OrderByRank {
		t.Errorf("order = rank %v updated %v desc %v, want updated desc", q.OrderByRank, q.OrderByUpdated, q.Desc)
	}
	for _, bad := range []string{
		`assignee = "u-a"`,
		`assignee WAS u-a`,
		`assignee WAS "u-a" DURING (startOfDay(-8d))`,
		`assignee WAS "u-a" DURING (endOfDay(), startOfDay(-8d))`,
	} {
		if _, err := ParseJQL(bad); err == nil {
			t.Errorf("ParseJQL(%q) accepted", bad)
		}
	}
}

func TestArchive_IsOptInDeterministicAndInvisibleToStandupQueries(t *testing.T) {
	defer guard(t)
	fx, err := ParseFixture(DefaultFixture)
	if err != nil {
		t.Fatalf("ParseFixture: %v", err)
	}
	now := time.Date(2026, 11, 23, 9, 0, 0, 0, time.UTC)
	plain := Materialize(fx, now, time.UTC)
	a := Materialize(fx, now, time.UTC)
	appendArchive(a, time.UTC)
	b := Materialize(fx, now, time.UTC)
	appendArchive(b, time.UTC)
	added := len(a.Issues) - len(plain.Issues)
	if added < 100 {
		t.Fatalf("archive added %d issues, want a year's worth (≥ 100)", added)
	}
	if len(b.Issues) != len(a.Issues) {
		t.Fatalf("archive is not deterministic: %d then %d issues", len(a.Issues), len(b.Issues))
	}
	keys := map[string]bool{}
	for i, is := range a.Issues {
		if keys[is.Key] {
			t.Fatalf("duplicate key %s", is.Key)
		}
		keys[is.Key] = true
		if i >= len(plain.Issues) && (is.Key != b.Issues[i].Key || is.Summary != b.Issues[i].Summary) {
			t.Fatalf("archive issue %d differs between runs: %s vs %s", i, is.Key, b.Issues[i].Key)
		}
	}
	// every standup query shape (jira-sync §2.8) matches the same issues with or without the archive
	for _, jql := range []string{
		`filter = 9001 AND status in ("To Do", "In Progress", "Code Review", "QA") ORDER BY Rank ASC`,
		`filter = 9001 AND status in ("Done") AND (updated >= -15d) ORDER BY Rank ASC`,
		`filter = 9002 AND status in ("Done") AND (updated >= -15d) ORDER BY Rank ASC`,
		`filter = 9001 AND sprint in openSprints() ORDER BY Rank ASC`,
		`filter = 9001 AND (sprint is EMPTY OR sprint not in openSprints()) AND status in ("To Do") ORDER BY Rank ASC`,
	} {
		q, err := ParseJQL(jql)
		if err != nil {
			t.Fatalf("ParseJQL(%s): %v", jql, err)
		}
		if p, w := matchKeys(t, plain, q), matchKeys(t, a, q); !equalStrings(p, w) {
			t.Errorf("%s: %d matches without the archive, %d with it", jql, len(p), len(w))
		}
	}
	// a History search finds a year of Iris's work on MOB, and more across all boards
	board, err := ParseJQL(`filter = 9001 AND assignee WAS "u-iris" DURING (startOfDay(-366d), endOfDay()) AND (updated >= -366d OR statusCategory != Done) ORDER BY updated DESC`)
	if err != nil {
		t.Fatal(err)
	}
	site, _ := ParseJQL(`assignee WAS "u-iris" DURING (startOfDay(-366d), endOfDay()) AND (updated >= -366d OR statusCategory != Done) ORDER BY updated DESC`)
	nb, ns := len(matchKeys(t, a, board)), len(matchKeys(t, a, site))
	if nb < 30 || ns <= nb {
		t.Errorf("Iris: %d on the MOB board, %d across Jira; want ≥ 30 and more across Jira", nb, ns)
	}
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestJQLMatch_StatusCategoryNotDone(t *testing.T) {
	defer guard(t)
	ds := &Dataset{
		Statuses: []DSStatus{{ID: "1", Name: "To Do", Category: "new"}, {ID: "4", Name: "Done", Category: "done"}},
		Issues:   []*DSIssue{{ID: "1", Key: "A-1", StatusID: "1"}, {ID: "2", Key: "A-2", StatusID: "4"}},
	}
	for jql, want := range map[string][]string{
		`statusCategory != Done`:     {"A-1"},
		`statusCategory != "Done"`:   {"A-1"},
		`NOT statusCategory != Done`: {"A-2"},
	} {
		q, err := ParseJQL(jql)
		if err != nil {
			t.Fatalf("ParseJQL(%s): %v", jql, err)
		}
		if got := matchKeys(t, ds, q); !equalStrings(got, want) {
			t.Errorf("%s matches %v, want %v", jql, got, want)
		}
	}
}
