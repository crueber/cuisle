package view

// History mode (docs/features/history/PLAN.md §4): BuildPersonHistory turns one person's candidate tickets into the
// Timeline rows. Pure: no I/O, deterministic for a snapshot.

import (
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/crueber/cuisle/internal/model"
)

// HistoryWindow returns the local days a rolling period covers (ending today, or offset whole periods earlier) and the
// instants that bound it: local midnight of the first day, and of the day after the last. Calendar arithmetic in now's
// location, so DST never shifts a day.
// ok is false for an unknown period or an offset outside 0..HistoryMaxOffset.
func HistoryWindow(period string, offset int, now time.Time) (fromDay, toDay string, from, to time.Time, ok bool) {
	n, known := PeriodDays[period]
	if !known || offset < 0 || offset > HistoryMaxOffset {
		return "", "", time.Time{}, time.Time{}, false
	}
	y, m, d := now.Date()
	loc := now.Location()
	last := d - offset*n
	from = time.Date(y, m, last-(n-1), 0, 0, 0, 0, loc)
	to = time.Date(y, m, last+1, 0, 0, 0, 0, loc)
	return from.Format(time.DateOnly), time.Date(y, m, last, 0, 0, 0, 0, loc).Format(time.DateOnly), from, to, true
}

// HistoryMaxOffset is how many whole periods back History steps.
const HistoryMaxOffset = 50

// HistoryFromDays is how many local days before today the period starts and ends (the search's relative days).
func HistoryFromDays(period string, offset int) (fromDays, toDays int) {
	n := PeriodDays[period]
	return offset*n + n - 1, offset * n
}

// historyBuilder carries one build.
type historyBuilder struct {
	s           model.PersonHistorySnapshot
	statusLanes map[string]string
	labels      map[string]string // lane → label
	end         time.Time         // min(To, Now): the end of what is known
}

// state is a ticket's status and owner over [from, to).
type histInterval struct {
	from, to time.Time
	status   string
	owner    string
}

// BuildPersonHistory builds the History view. A candidate counts when the person was its assignee at some instant of
// the period while it was not done (assigned at any time in the period; a ticket finished before the period and left
// assigned to them does not count).
func BuildPersonHistory(s model.PersonHistorySnapshot) PersonHistoryView {
	b := &historyBuilder{s: s, statusLanes: map[string]string{}, labels: map[string]string{}}
	for _, sl := range s.Config.StatusLanes {
		b.statusLanes[sl.StatusID] = sl.Lane
	}
	b.end = s.To
	if s.Now.Before(b.end) {
		b.end = s.Now
	}
	lanes := laneInfos(s.Config, true)
	for _, l := range lanes {
		b.labels[l.Lane] = l.Label
	}

	v := PersonHistoryView{
		StandupID: s.StandupID, Period: s.Period, Offset: s.Offset,
		From: s.FromDay, To: s.ToDay, FromMs: s.From.UnixMilli(), ToMs: s.To.UnixMilli(), NowMs: s.Now.UnixMilli(),
		Label: periodLabel(s.From, s.To), Lanes: lanes, Rows: []HistoryRow{},
		People: []HistoryPerson{}, IssueURLPrefix: s.IssueURLPrefix,
	}
	v.Person = b.person(s.AccountID, false)
	v.Resolution, v.Ticks = historyTicks(s.Period, s.From, s.To)

	type built struct {
		row   HistoryRow
		group int
	}
	var all []built
	for _, h := range s.Issues {
		iv := b.intervals(h)
		if !b.counts(iv) {
			continue
		}
		row := b.row(h, iv)
		group := map[string]int{"open": 0, "done": 1, "handed": 2}[row.Outcome]
		all = append(all, built{row: row, group: group})
	}
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].group != all[j].group {
			return all[i].group < all[j].group
		}
		if all[i].row.FirstAt != all[j].row.FirstAt {
			return all[i].row.FirstAt < all[j].row.FirstAt
		}
		return all[i].row.Key < all[j].row.Key
	})
	for _, x := range all {
		v.Rows = append(v.Rows, x.row)
		switch x.row.Outcome {
		case "open":
			v.Counts.Open++
		case "done":
			v.Counts.Done++
		default:
			v.Counts.Handed++
		}
	}
	v.Counts.Tickets = len(v.Rows)

	// the rail: speakers in speaking order, then the shown person when they are not one of them
	seen := map[string]bool{}
	for _, sp := range s.Config.Speakers {
		if !sp.Included || sp.AccountID == "" || sp.AccountID == model.UnassignedID || seen[sp.AccountID] {
			continue
		}
		seen[sp.AccountID] = true
		v.People = append(v.People, b.person(sp.AccountID, true))
	}
	if !seen[s.AccountID] {
		v.People = append(v.People, v.Person)
	}
	for i := range v.People {
		if v.People[i].ID == s.AccountID {
			v.People[i].Count = len(v.Rows)
		}
	}
	v.Person.Count = len(v.Rows)
	v.Person.Speaker = seen[s.AccountID]
	if !s.Fetch.FetchedAt.IsZero() {
		v.Fetch = HistoryFetch{FetchedAt: s.Fetch.FetchedAt.UnixMilli(), Total: s.Fetch.Total, Hydrated: s.Fetch.Hydrated}
	}
	return v
}

// person names an account for the rail and the title; Count is the stored count (-1 = never fetched).
func (b *historyBuilder) person(acc string, speaker bool) HistoryPerson {
	name := b.s.People[acc].DisplayName
	if name == "" {
		for _, sp := range b.s.Config.Speakers {
			if sp.AccountID == acc {
				name = sp.Name
			}
		}
	}
	if name == "" {
		name = acc
	}
	first := name
	if f := strings.Fields(name); len(f) > 0 {
		first = f[0]
	}
	count := -1
	if n, ok := b.s.Shown[acc]; ok {
		count = n
	}
	return HistoryPerson{ID: acc, Name: name, First: first, Initials: Initials(name), Speaker: speaker, Count: count}
}

// lane is the lane a status shows as: the standup's lane when it is a working lane or done, else the status category
// (new → todo, indeterminate → prog, done → done; anything else → todo). Statuses outside the board (all of Jira)
// land here too.
func (b *historyBuilder) lane(statusID string) string {
	if l, ok := b.statusLanes[statusID]; ok && model.IsShownLane(l) {
		return l
	}
	switch b.s.Statuses[statusID].Category {
	case "done":
		return model.LaneDone
	case "indeterminate":
		return model.LaneProg
	}
	return model.LaneTodo
}

// intervals is the ticket's status and owner from its creation to the end of what is known, in constant pieces.
func (b *historyBuilder) intervals(h model.HistoryIssue) []histInterval {
	status := h.Issue.StatusID
	if len(h.Status) > 0 {
		status = h.Status[0].From
	}
	owner := h.Issue.AssigneeID
	if len(h.Assignee) > 0 {
		owner = h.Assignee[0].From
	}
	type change struct {
		at             time.Time
		status, owner  string
		isStatus, isAs bool
	}
	var cs []change
	for _, c := range h.Status {
		cs = append(cs, change{at: c.At, status: c.To, isStatus: true})
	}
	for _, c := range h.Assignee {
		cs = append(cs, change{at: c.At, owner: c.To, isAs: true})
	}
	sort.SliceStable(cs, func(i, j int) bool { return cs[i].at.Before(cs[j].at) })
	start := h.Issue.CreatedAt
	var out []histInterval
	cur := histInterval{from: start, status: status, owner: owner}
	for _, c := range cs {
		at := c.at
		if at.Before(start) {
			at = start
		}
		if at.After(cur.from) {
			cur.to = at
			out = append(out, cur)
			cur = histInterval{from: at, status: cur.status, owner: cur.owner}
		}
		if c.isStatus {
			cur.status = c.status
		}
		if c.isAs {
			cur.owner = c.owner
		}
	}
	end := b.s.Now
	if end.Before(cur.from) {
		end = cur.from
	}
	cur.to = end
	return append(out, cur)
}

// counts reports whether the person had the ticket at some instant of the period while it was not done.
func (b *historyBuilder) counts(iv []histInterval) bool {
	for _, x := range iv {
		from, to := clip(x.from, x.to, b.s.From, b.end)
		if to.After(from) && x.owner == b.s.AccountID && b.lane(x.status) != model.LaneDone {
			return true
		}
	}
	return false
}

func clip(a, b, lo, hi time.Time) (time.Time, time.Time) {
	if a.Before(lo) {
		a = lo
	}
	if b.After(hi) {
		b = hi
	}
	return a, b
}

// at returns the interval holding t (the last one when t is past the end).
func at(iv []histInterval, t time.Time) histInterval {
	for _, x := range iv {
		if !t.Before(x.from) && t.Before(x.to) {
			return x
		}
	}
	if len(iv) > 0 && !t.Before(iv[len(iv)-1].to) {
		return iv[len(iv)-1]
	}
	if len(iv) > 0 {
		return iv[0]
	}
	return histInterval{}
}

// row builds the Timeline row of a ticket that counts.
func (b *historyBuilder) row(h model.HistoryIssue, iv []histInterval) HistoryRow {
	me := b.s.AccountID
	typ := h.TypeKind
	if typ == "" {
		typ = "other"
	}
	endState := at(iv, b.end.Add(-time.Millisecond))
	r := HistoryRow{
		IssueID: h.LocalID, Key: h.Issue.Key, Summary: h.Issue.Summary, Type: typ,
		Lane: b.lane(endState.status), StatusName: b.s.Statuses[endState.status].Name,
		Segments: []HistorySegment{}, Times: []HistoryLaneTime{},
	}
	// first instant in the period the person had it
	for _, x := range iv {
		from, to := clip(x.from, x.to, b.s.From, b.end)
		if to.After(from) && x.owner == me {
			r.FirstAt = from.UnixMilli()
			break
		}
	}
	// segments and lane times within the period (never the Done lane)
	timeByLane := map[string]int64{}
	var laneOrder []string
	for _, x := range iv {
		from, to := clip(x.from, x.to, b.s.From, b.end)
		if !to.After(from) {
			continue
		}
		lane := b.lane(x.status)
		if lane == model.LaneDone {
			continue
		}
		if _, ok := timeByLane[lane]; !ok {
			laneOrder = append(laneOrder, lane)
		}
		timeByLane[lane] += to.Sub(from).Milliseconds()
		seg := HistorySegment{Lane: lane, From: from.UnixMilli(), To: to.UnixMilli(), Mine: x.owner == me}
		if !seg.Mine {
			seg.OwnerInitials = b.initials(x.owner)
		}
		if n := len(r.Segments); n > 0 {
			last := &r.Segments[n-1]
			if last.Lane == seg.Lane && last.Mine == seg.Mine && last.OwnerInitials == seg.OwnerInitials && last.To == seg.From {
				last.To = seg.To
				continue
			}
		}
		r.Segments = append(r.Segments, seg)
	}
	for _, l := range laneOrder {
		r.Times = append(r.Times, HistoryLaneTime{Lane: l, Label: b.laneLabel(l), Ms: timeByLane[l]})
	}

	// outcome
	var doneAt time.Time
	if b.lane(endState.status) == model.LaneDone {
		for i := len(iv) - 1; i > 0; i-- {
			if iv[i].from.After(b.end) {
				continue
			}
			if b.lane(iv[i].status) == model.LaneDone && b.lane(iv[i-1].status) != model.LaneDone {
				doneAt = iv[i].from
				break
			}
		}
		if doneAt.IsZero() && len(iv) > 0 {
			doneAt = iv[0].from
		}
		r.DoneAt = doneAt.UnixMilli()
		if at(iv, doneAt.Add(-time.Millisecond)).owner == me {
			r.Outcome = "done"
		} else {
			r.Outcome = "handed"
		}
	} else if endState.owner == me {
		r.Outcome = "open"
	} else {
		r.Outcome = "handed"
	}
	if r.Outcome == "handed" {
		// who had it right after the person last did
		for i := len(iv) - 1; i >= 0; i-- {
			if iv[i].owner == me && !iv[i].from.After(b.end) {
				if i+1 < len(iv) {
					r.HandedTo = iv[i+1].owner
				}
				break
			}
		}
		r.HandedToName = b.name(r.HandedTo)
		r.HandedToInitials = b.initials(r.HandedTo)
	}
	if r.Outcome == "open" {
		start := time.UnixMilli(r.FirstAt)
		for i := 1; i < len(iv); i++ { // when work started (first move past To Do), if earlier
			if isStarted(b.lane(iv[i-1].status), b.lane(iv[i].status)) {
				if iv[i].from.Before(start) {
					start = iv[i].from
				}
				break
			}
		}
		r.OpenDays = localDays(start, b.end)
	}
	return r
}

// isStarted reports whether moving from lane a to lane b starts work: out of To Do (or nothing) into a working lane.
func isStarted(a, b string) bool {
	return (a == model.LaneTodo || a == "") && b != model.LaneTodo && b != model.LaneDone && model.IsWorkingLane(b)
}

// localDays counts the local calendar days from a to b, at least 1.
func localDays(a, b time.Time) int {
	loc := b.Location()
	ay, am, ad := a.In(loc).Date()
	by, bm, bd := b.Add(-time.Millisecond).In(loc).Date()
	n := int(time.Date(by, bm, bd, 12, 0, 0, 0, time.UTC).Sub(time.Date(ay, am, ad, 12, 0, 0, 0, time.UTC)).Hours()/24) + 1
	if n < 1 {
		return 1
	}
	return n
}

func (b *historyBuilder) name(acc string) string {
	if acc == "" {
		return ""
	}
	if n := b.s.People[acc].DisplayName; n != "" {
		return n
	}
	for _, sp := range b.s.Config.Speakers {
		if sp.AccountID == acc && sp.Name != "" {
			return sp.Name
		}
	}
	return acc
}

func (b *historyBuilder) initials(acc string) string {
	if acc == "" {
		return ""
	}
	return Initials(b.name(acc))
}

func (b *historyBuilder) laneLabel(lane string) string {
	if l := b.labels[lane]; l != "" {
		return l
	}
	return b.s.Config.LaneLabel(lane)
}

// historyTicks are the axis unit starts: every day (week, month), Monday (quarter) or month 1st (year).
func historyTicks(period string, from, to time.Time) (string, []HistoryTick) {
	res := "day"
	switch period {
	case PeriodQuarter:
		res = "week"
	case PeriodYear:
		res = "month"
	}
	ticks := []HistoryTick{}
	loc := from.Location()
	for d := 0; ; d++ {
		y, m, dd := from.Date()
		t := time.Date(y, m, dd+d, 0, 0, 0, 0, loc)
		if !t.Before(to) {
			break
		}
		wd := t.Weekday()
		switch res {
		case "day":
			tk := HistoryTick{At: t.UnixMilli(), Weekend: wd == time.Saturday || wd == time.Sunday, Major: wd == time.Monday}
			if period == PeriodWeek {
				tk.Label = t.Format("Mon 2")
			} else if tk.Major || d == 0 {
				tk.Label = t.Format("2 Jan")
			} else {
				tk.Label = strconv.Itoa(t.Day())
			}
			ticks = append(ticks, tk)
		case "week":
			if wd == time.Monday {
				ticks = append(ticks, HistoryTick{At: t.UnixMilli(), Label: t.Format("2 Jan"), Major: t.Day() <= 7})
			}
		case "month":
			if t.Day() == 1 {
				tk := HistoryTick{At: t.UnixMilli(), Label: t.Format("Jan"), Major: t.Month() == time.January}
				if tk.Major {
					tk.Label = t.Format("Jan 2006")
				}
				ticks = append(ticks, tk)
			}
		}
	}
	return res, ticks
}

// periodLabel is "26 Nov – 2 Dec 2026", or "3 Dec 2025 – 2 Dec 2026" across a year end.
func periodLabel(from, to time.Time) string {
	last := to.AddDate(0, 0, -1)
	if from.Year() == last.Year() {
		return from.Format("2 Jan") + " – " + last.Format("2 Jan 2006")
	}
	return from.Format("2 Jan 2006") + " – " + last.Format("2 Jan 2006")
}
