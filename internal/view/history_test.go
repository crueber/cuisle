package view

// History mode builder (docs/features/history/PLAN.md §4): which tickets count, outcomes, segments, hand-offs, Journal
// events and buckets, the axis, and the rolling window.

import (
	"reflect"
	"testing"
	"time"

	"github.com/crueber/cuisle/internal/model"
)

var histLoc = time.FixedZone("UTC-5", -5*3600)

// histNow is Wed 2 Dec 2026, 15:00 local. The month period is 3 Nov – 2 Dec.
var histNow = time.Date(2026, 12, 2, 15, 0, 0, 0, histLoc)

func hday(d, h int) time.Time { return time.Date(2026, 11, d, h, 0, 0, 0, histLoc) } // a November instant

type histIssue struct {
	id       int64
	key      string
	created  time.Time
	status   string // current
	assignee string // current
	sc       []model.StatusChange
	ac       []model.AssigneeChange
}

func sc(at time.Time, from, to string) model.StatusChange {
	return model.StatusChange{At: at, From: from, To: to}
}
func ac(at time.Time, from, to string) model.AssigneeChange {
	return model.AssigneeChange{At: at, From: from, To: to}
}

func histSnap(t *testing.T, period string, offset int, issues ...histIssue) model.PersonHistorySnapshot {
	t.Helper()
	fromDay, toDay, from, to, ok := HistoryWindow(period, offset, histNow)
	if !ok {
		t.Fatal("HistoryWindow refused")
	}
	s := model.PersonHistorySnapshot{
		StandupID: 7, Config: baseConfig(), AccountID: "a1", Scope: ScopeBoard, Period: period, Offset: offset,
		FromDay: fromDay, ToDay: toDay, From: from, To: to, Now: histNow,
		People: map[string]model.Person{
			"a1": {AccountID: "a1", DisplayName: "Iris Calloway"}, "a2": {AccountID: "a2", DisplayName: "Silas Webb"},
			"a6": {AccountID: "a6", DisplayName: "Noor Abadi"},
		},
		Statuses: baseStatuses(), Shown: map[string]int{"a2": 4},
	}
	for _, h := range issues {
		s.Issues = append(s.Issues, model.HistoryIssue{
			LocalID: h.id, TypeKind: "story",
			Issue:  model.Issue{Key: h.key, Summary: h.key + " summary", StatusID: h.status, AssigneeID: h.assignee, CreatedAt: h.created},
			Status: h.sc, Assignee: h.ac,
		})
	}
	return s
}

func rowByKey(v PersonHistoryView, key string) *HistoryRow {
	for i := range v.Rows {
		if v.Rows[i].Key == key {
			return &v.Rows[i]
		}
	}
	return nil
}

func TestHistoryWindow_RollingPeriodsAndOffsets(t *testing.T) {
	for _, c := range []struct {
		period   string
		offset   int
		from, to string
	}{
		{PeriodWeek, 0, "2026-11-26", "2026-12-02"},
		{PeriodWeek, 1, "2026-11-19", "2026-11-25"},
		{PeriodMonth, 0, "2026-11-03", "2026-12-02"},
		{PeriodQuarter, 0, "2026-09-03", "2026-12-02"},
		{PeriodYear, 0, "2025-12-03", "2026-12-02"},
	} {
		fromDay, toDay, from, to, ok := HistoryWindow(c.period, c.offset, histNow)
		if !ok || fromDay != c.from || toDay != c.to {
			t.Errorf("%s %d: %s..%s (%v), want %s..%s", c.period, c.offset, fromDay, toDay, ok, c.from, c.to)
		}
		if from.Hour() != 0 || to.Hour() != 0 || from.Location() != histLoc {
			t.Errorf("%s: bounds %v..%v are not local midnights", c.period, from, to)
		}
		if fd, td := HistoryFromDays(c.period, c.offset); fd-td != PeriodDays[c.period]-1 {
			t.Errorf("%s: relative days %d..%d", c.period, fd, td)
		}
	}
	if _, _, _, _, ok := HistoryWindow("fortnight", 0, histNow); ok {
		t.Error("an unknown period was accepted")
	}
	if _, _, _, _, ok := HistoryWindow(PeriodWeek, HistoryMaxOffset+1, histNow); ok {
		t.Error("an offset past the limit was accepted")
	}
}

func TestBuildPersonHistory_WhatCountsAndOutcomes(t *testing.T) {
	v := BuildPersonHistory(histSnap(t, PeriodMonth, 0,
		// started 10 Nov, finished 14 Nov, Iris's throughout
		histIssue{id: 1, key: "M-1", created: hday(9, 9), status: sDone, assignee: "a1",
			ac: []model.AssigneeChange{ac(hday(9, 9), "", "a1")},
			sc: []model.StatusChange{sc(hday(10, 9), sTodo, sProg), sc(hday(12, 9), sProg, sReview), sc(hday(14, 9), sReview, sDone)}},
		// Iris starts it, hands it to Silas in review on 20 Nov; Silas finishes it
		histIssue{id: 2, key: "M-2", created: hday(16, 9), status: sDone, assignee: "a2",
			ac: []model.AssigneeChange{ac(hday(16, 9), "", "a1"), ac(hday(20, 12), "a1", "a2")},
			sc: []model.StatusChange{sc(hday(17, 9), sTodo, sProg), sc(hday(20, 10), sProg, sReview), sc(hday(22, 9), sReview, sDone)}},
		// picked up from Noor on 25 Nov, still in progress with Iris
		histIssue{id: 3, key: "M-3", created: hday(18, 9), status: sProg, assignee: "a1",
			ac: []model.AssigneeChange{ac(hday(18, 9), "", "a6"), ac(hday(25, 9), "a6", "a1")},
			sc: []model.StatusChange{sc(hday(24, 9), sTodo, sProg)}},
		// finished in October and still assigned to Iris: does not count
		histIssue{id: 4, key: "M-4", created: time.Date(2026, 10, 1, 9, 0, 0, 0, histLoc), status: sDone, assignee: "a1",
			sc: []model.StatusChange{sc(time.Date(2026, 10, 5, 9, 0, 0, 0, histLoc), sTodo, sDone)}},
		// idle in To Do since September, assigned to Iris all along (no changelog at all): counts, open
		histIssue{id: 5, key: "M-5", created: time.Date(2026, 9, 1, 9, 0, 0, 0, histLoc), status: sTodo, assignee: "a1"},
		// never Iris's: does not count
		histIssue{id: 6, key: "M-6", created: hday(5, 9), status: sProg, assignee: "a2"},
	))
	if got := []string{v.Rows[0].Key, v.Rows[1].Key, v.Rows[2].Key, v.Rows[3].Key}; len(v.Rows) != 4 || !reflect.DeepEqual(got, []string{"M-5", "M-3", "M-1", "M-2"}) {
		t.Fatalf("rows = %+v, want M-5 M-3 (open, by first had), M-1 (done), M-2 (handed)", v.Rows)
	}
	if v.Counts != (HistoryCounts{Tickets: 4, Done: 1, Open: 2, Handed: 1}) {
		t.Errorf("counts = %+v", v.Counts)
	}
	m1 := rowByKey(v, "M-1")
	if m1.Outcome != "done" || m1.DoneAt != hday(14, 9).UnixMilli() || m1.Lane != model.LaneDone {
		t.Errorf("M-1 = %+v, want done on 14 Nov", m1)
	}
	wantSegs := []HistorySegment{
		{Lane: model.LaneTodo, From: hday(9, 9).UnixMilli(), To: hday(10, 9).UnixMilli(), Mine: true},
		{Lane: model.LaneProg, From: hday(10, 9).UnixMilli(), To: hday(12, 9).UnixMilli(), Mine: true},
		{Lane: model.LaneReview, From: hday(12, 9).UnixMilli(), To: hday(14, 9).UnixMilli(), Mine: true},
	}
	if !reflect.DeepEqual(m1.Segments, wantSegs) {
		t.Errorf("M-1 segments = %+v, want %+v (never the Done lane)", m1.Segments, wantSegs)
	}
	if len(m1.Times) != 3 || m1.Times[1].Lane != model.LaneProg || m1.Times[1].Ms != 2*24*3600*1000 {
		t.Errorf("M-1 times = %+v", m1.Times)
	}
	m2 := rowByKey(v, "M-2")
	if m2.Outcome != "handed" || m2.HandedTo != "a2" || m2.HandedToInitials != "SW" {
		t.Errorf("M-2 = %+v, want handed to Silas", m2)
	}
	last := m2.Segments[len(m2.Segments)-1]
	if last.Mine || last.OwnerInitials != "SW" || last.Lane != model.LaneReview {
		t.Errorf("M-2's last segment = %+v, want Silas's review, not Iris's", last)
	}
	m3 := rowByKey(v, "M-3")
	if m3.Outcome != "open" || m3.FirstAt != hday(25, 9).UnixMilli() || m3.Segments[0].Mine || m3.Segments[0].OwnerInitials != "NA" {
		t.Errorf("M-3 = %+v, want open, first had 25 Nov, Noor's part first", m3)
	}
	if m5 := rowByKey(v, "M-5"); m5.Outcome != "open" || m5.FirstAt != v.FromMs || m5.OpenDays != 30 {
		t.Errorf("M-5 = %+v, want open from the period's start, 30 days", m5)
	}
}

func TestBuildPersonHistory_JournalEventsAndBuckets(t *testing.T) {
	v := BuildPersonHistory(histSnap(t, PeriodWeek, 0,
		histIssue{id: 2, key: "M-2", created: hday(26, 9), status: sDone, assignee: "a2",
			ac: []model.AssigneeChange{ac(hday(26, 9), "", "a1"), ac(hday(28, 12), "a1", "a2")},
			sc: []model.StatusChange{sc(hday(27, 9), sTodo, sProg), sc(hday(28, 10), sProg, sReview), sc(hday(30, 9), sReview, sDone)}},
		histIssue{id: 3, key: "M-3", created: hday(26, 9), status: sDone, assignee: "a1",
			ac: []model.AssigneeChange{ac(hday(26, 9), "", "a6"), ac(hday(29, 9), "a6", "a1")},
			sc: []model.StatusChange{sc(hday(27, 9), sTodo, sProg), sc(time.Date(2026, 12, 1, 9, 0, 0, 0, histLoc), sProg, sDone)}},
	))
	if len(v.Journal) != 7 || v.Journal[0].Label != "Wed 2 Dec" || v.Journal[6].Label != "Thu 26 Nov" {
		t.Fatalf("journal = %d buckets, first %q last %q; want 7 days, newest first", len(v.Journal), v.Journal[0].Label, v.Journal[6].Label)
	}
	kinds := map[string][]string{}
	for _, bk := range v.Journal {
		for _, e := range bk.Events {
			kinds[bk.Label] = append(kinds[bk.Label], v.Rows[e.Row].Key+":"+e.Kind+":"+e.OtherInitials)
		}
	}
	want := map[string][]string{
		"Fri 27 Nov": {"M-2:started:"}, // M-3 was started by Noor: not Iris's start
		"Sat 28 Nov": {"M-2:handed:SW"},
		"Sun 29 Nov": {"M-3:received:NA"},
		"Tue 1 Dec":  {"M-3:finished:"}, // M-2 was finished by Silas on 30 Nov: not Iris's
	}
	if !reflect.DeepEqual(kinds, want) {
		t.Errorf("events = %v\nwant %v", kinds, want)
	}
	if v.Journal[1].Finished != 1 || v.Journal[1].Label != "Tue 1 Dec" {
		t.Errorf("Tue 1 Dec bucket = %+v", v.Journal[1])
	}
}

func TestBuildPersonHistory_AxisPeopleAndUnmappedStatuses(t *testing.T) {
	for _, c := range []struct {
		period string
		res    string
		ticks  int
	}{
		{PeriodWeek, "day", 7}, {PeriodMonth, "day", 30}, {PeriodQuarter, "week", 13}, {PeriodYear, "month", 12},
	} {
		v := BuildPersonHistory(histSnap(t, c.period, 0))
		if v.Resolution != c.res || len(v.Ticks) != c.ticks {
			t.Errorf("%s: %s axis with %d ticks, want %s with %d", c.period, v.Resolution, len(v.Ticks), c.res, c.ticks)
		}
		buckets := map[string]int{PeriodWeek: 7, PeriodMonth: 30, PeriodQuarter: 14, PeriodYear: 13}[c.period]
		if len(v.Journal) != buckets {
			t.Errorf("%s: %d journal buckets, want %d", c.period, len(v.Journal), buckets)
		}
	}
	v := BuildPersonHistory(histSnap(t, PeriodYear, 0))
	if v.Ticks[0].Label != "Jan 2026" || !v.Ticks[0].Major || v.Ticks[1].Label != "Feb" || v.Label != "3 Dec 2025 – 2 Dec 2026" {
		t.Errorf("year axis = %+v, label %q", v.Ticks[:2], v.Label)
	}
	// rail: included speakers in order with stored counts (-1 = never fetched), the person's own count is what shows
	var ids []string
	for _, p := range v.People {
		ids = append(ids, p.ID)
	}
	if !reflect.DeepEqual(ids, []string{"a1", "a2", "a4"}) || v.People[1].Count != 4 || v.People[2].Count != -1 || v.People[0].Count != 0 {
		t.Errorf("people = %+v", v.People)
	}
	// a status the board doesn't map (all of Jira) falls back to its category
	s := histSnap(t, PeriodWeek, 0, histIssue{id: 9, key: "W-9", created: hday(27, 9), status: "77", assignee: "a1"})
	s.Scope = ScopeSite
	s.Statuses["77"] = model.Status{ID: "77", Name: "Building", Category: "indeterminate"}
	v = BuildPersonHistory(s)
	if len(v.Rows) != 1 || v.Rows[0].Lane != model.LaneProg || v.Rows[0].StatusName != "Building" {
		t.Errorf("unmapped status row = %+v, want the In Progress lane by category", v.Rows)
	}
	// someone outside the speakers is added to the rail
	s = histSnap(t, PeriodWeek, 0)
	s.AccountID = "a6"
	if v := BuildPersonHistory(s); v.People[len(v.People)-1].ID != "a6" || v.Person.Name != "Noor Abadi" || v.Person.Speaker {
		t.Errorf("non-speaker: people %+v, person %+v", v.People, v.Person)
	}
}
