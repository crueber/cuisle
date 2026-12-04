package jiratest

import (
	"sort"
	"strings"
	"time"
)

// JQL is a parsed query of the supported subset: filter = N, sprint in (…), sprint in openSprints(),
// sprint is EMPTY, sprint not in openSprints(), status in (…) (ids or quoted names), id in (…), updated >= -Nd,
// assignee WAS "<account id>" [DURING (startOfDay([-Nd]), endOfDay([-Nd]))] and statusCategory != <name> (History
// mode), AND/OR/NOT/() and
// ORDER BY Rank|updated [ASC|DESC].
type JQL struct {
	root           node
	OrderByRank    bool
	OrderByUpdated bool
	Desc           bool
}

type node interface {
	eval(ds *Dataset, is *DSIssue) bool
}

// ParseJQL parses s; unsupported syntax → error with a Jira-like message.
func ParseJQL(s string) (*JQL, error) {
	toks, err := lexJQL(s)
	if err != nil {
		return nil, err
	}
	p := &jqlParser{toks: toks}
	if p.peek().kind == tokEOF {
		return nil, jqlError(0, "the query is empty")
	}
	root, err := p.parseOr()
	if err != nil {
		return nil, err
	}
	q := &JQL{root: root}
	if p.acceptKeyword("ORDER") {
		if !p.acceptKeyword("BY") {
			return nil, p.unexpected()
		}
		switch {
		case p.acceptKeyword("RANK"):
			q.OrderByRank = true
		case p.acceptKeyword("UPDATED"):
			q.OrderByUpdated = true
		default:
			return nil, jqlError(p.peek().pos, "only ORDER BY Rank or updated is supported")
		}
		switch {
		case p.acceptKeyword("ASC"):
		case p.acceptKeyword("DESC"):
			q.Desc = true
		}
	}
	if p.peek().kind != tokEOF {
		return nil, p.unexpected()
	}
	return q, nil
}

// Match reports whether is matches q in ds ("filter = N" matches issues of the board whose FilterID is N).
func (q *JQL) Match(ds *Dataset, is *DSIssue) bool { return q.root.eval(ds, is) }

// ── evaluation ──────────────────────────────────────────────────────────────────────────────────

type orNode struct{ l, r node }

func (n orNode) eval(ds *Dataset, is *DSIssue) bool { return n.l.eval(ds, is) || n.r.eval(ds, is) }

type andNode struct{ l, r node }

func (n andNode) eval(ds *Dataset, is *DSIssue) bool { return n.l.eval(ds, is) && n.r.eval(ds, is) }

type notNode struct{ x node }

func (n notNode) eval(ds *Dataset, is *DSIssue) bool { return !n.x.eval(ds, is) }

type filterNode struct{ id int }

func (n filterNode) eval(ds *Dataset, is *DSIssue) bool {
	b := boardByID(ds, is.BoardID)
	return b != nil && b.FilterID == n.id
}

type sprintInNode struct{ ids []int }

func (n sprintInNode) eval(_ *Dataset, is *DSIssue) bool {
	for _, sid := range is.SprintIDs {
		for _, want := range n.ids {
			if sid == want {
				return true
			}
		}
	}
	return false
}

// openSprintsNode is "sprint in openSprints()": any sprint that is not closed (active or future).
type openSprintsNode struct{}

func (openSprintsNode) eval(ds *Dataset, is *DSIssue) bool {
	for _, sid := range is.SprintIDs {
		if sp := findSprint(ds, sid); sp != nil && sp.State != "closed" {
			return true
		}
	}
	return false
}

type sprintEmptyNode struct{}

func (sprintEmptyNode) eval(_ *Dataset, is *DSIssue) bool { return len(is.SprintIDs) == 0 }

// statusInNode matches a status by id, or (quoted values only) by id or case-insensitive name.
type statusInNode struct{ vals []jqlValue }

func (n statusInNode) eval(ds *Dataset, is *DSIssue) bool {
	name := statusName(ds, is.StatusID)
	for _, v := range n.vals {
		if v.text == is.StatusID || (v.quoted && strings.EqualFold(v.text, name)) {
			return true
		}
	}
	return false
}

type idInNode struct{ vals []jqlValue }

func (n idInNode) eval(_ *Dataset, is *DSIssue) bool {
	for _, v := range n.vals {
		if v.text == is.ID {
			return true
		}
	}
	return false
}

// updatedNode is "updated >= -Nd": inclusive, measured back from Dataset.Now.
type updatedNode struct{ days int }

func (n updatedNode) eval(ds *Dataset, is *DSIssue) bool {
	threshold := ds.Now.Add(-time.Duration(n.days) * 24 * time.Hour)
	return !is.Updated.Before(threshold)
}

// statusCategoryNode is `statusCategory = <name>` (used negated: `statusCategory != Done`). Jira's category names map to
// the fake's keys: "to do" → new, "in progress" → indeterminate, "done" → done.
type statusCategoryNode struct{ name string }

func (n statusCategoryNode) eval(ds *Dataset, is *DSIssue) bool {
	want := map[string]string{"to do": "new", "new": "new", "in progress": "indeterminate", "indeterminate": "indeterminate", "done": "done"}[n.name]
	for _, s := range ds.Statuses {
		if s.ID == is.StatusID {
			return s.Category == want
		}
	}
	return false
}

// assigneeWasNode is `assignee WAS "<id>"` with an optional DURING (startOfDay(-Nd), endOfDay(-Md)): true when the
// issue's assignee was that account at any instant of the interval (or ever, without DURING), the current value
// included, as Jira's WAS operator reads the changelog. Days count back from the dataset's local today.
type assigneeWasNode struct {
	account          string
	during           bool
	fromDays, toDays int // startOfDay(-fromDays) … endOfDay(-toDays)
}

func (n assigneeWasNode) eval(ds *Dataset, is *DSIssue) bool {
	var changes []DSChange
	for _, c := range is.Changelog {
		if c.FieldID == "assignee" {
			changes = append(changes, c)
		}
	}
	sort.SliceStable(changes, func(a, b int) bool { return changes[a].At.Before(changes[b].At) })
	if !n.during {
		if is.Assignee == n.account {
			return true
		}
		for _, c := range changes {
			if c.From == n.account || c.To == n.account {
				return true
			}
		}
		return false
	}
	loc := ds.Loc
	if loc == nil {
		loc = time.Local
	}
	today := ds.Now.In(loc)
	dayStart := func(ago int) time.Time {
		d := today.AddDate(0, 0, -ago)
		return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, loc)
	}
	from, to := dayStart(n.fromDays), dayStart(n.toDays).AddDate(0, 0, 1).Add(-time.Millisecond)
	if is.Created.After(to) {
		return false
	}
	// the value at the start of the interval: the last change at or before it, else the first change's "from", else now
	at := is.Assignee
	if len(changes) > 0 {
		at = changes[0].From
		for _, c := range changes {
			if c.At.After(from) {
				break
			}
			at = c.To
		}
	}
	if at == n.account {
		return true
	}
	for _, c := range changes {
		if !c.At.Before(from) && !c.At.After(to) && c.To == n.account {
			return true
		}
	}
	return false
}

// ── lookups ─────────────────────────────────────────────────────────────────────────────────────

func boardByID(ds *Dataset, id int) *DSBoard {
	for i := range ds.Boards {
		if ds.Boards[i].ID == id {
			return &ds.Boards[i]
		}
	}
	return nil
}

func findSprint(ds *Dataset, id int) *DSSprint {
	for i := range ds.Boards {
		for j := range ds.Boards[i].Sprints {
			if sp := &ds.Boards[i].Sprints[j]; sp.ID == id {
				return sp
			}
		}
	}
	return nil
}

func statusName(ds *Dataset, id string) string {
	for _, st := range ds.Statuses {
		if st.ID == id {
			return st.Name
		}
	}
	return ""
}
