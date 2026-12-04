package jiratest

import (
	"strconv"
	"time"
)

// ArchiveFirstDay and ArchiveLastDay bound the archive in days before today: every archived ticket was created no
// earlier than ArchiveFirstDay days ago and finished at least ArchiveLastDay days ago, so none of them matches a standup
// query (they are done, in no sprint, and last updated before the done query's -15d window). Only a History search
// (assignee WAS … DURING …) finds them.
const (
	ArchiveFirstDay = 360
	ArchiveLastDay  = 20
)

// archiveBoards are the boards that get an archive: each assignee of a current ticket gets about a year of finished work.
func archiveBoards() map[string]int { return map[string]int{"MOB": 600, "WEB": 300} } // project key → first archived key number (below the fixture's)

// ArchiveCrossProject is the person who also has archived tickets on another board (History's "All of Jira" scope).
const ArchiveCrossProject = "u-iris"

// appendArchive adds a deterministic year of finished tickets for the people on archiveBoards (Options.Archive). Some
// tickets change hands mid-way (handed on or picked up), so History has hand-offs to show. The standup screens never see
// these tickets; their numbers, ids and changelog ids sit apart from the fixture's.
func appendArchive(ds *Dataset, loc *time.Location) {
	if loc == nil {
		loc = time.Local
	}
	today := ds.Now.In(loc)
	day := func(daysAgo int, hour int) time.Time {
		d := today.AddDate(0, 0, -daysAgo)
		return time.Date(d.Year(), d.Month(), d.Day(), hour, 0, 0, 0, loc)
	}
	seed := uint32(20261203)
	rnd := func(n int) int { // xorshift32: deterministic across runs and platforms
		seed ^= seed << 13
		seed ^= seed >> 17
		seed ^= seed << 5
		return int(seed % uint32(n))
	}
	statusID := func(name string) string {
		for _, s := range ds.Statuses {
			if s.Name == name {
				return s.ID
			}
		}
		return ""
	}
	nextID, nextChange, nextComment := 50001, 90001, 95001
	nextKey := archiveBoards()
	typeIDs := []string{}
	for _, t := range ds.Types {
		if !t.Subtask && t.Hierarchy == 0 {
			typeIDs = append(typeIDs, t.ID)
		}
	}

	add := func(b DSBoard, key string, owner string, others []string, createdAgo int) {
		var lanes []string // first status of every column, left to right
		for _, c := range b.Columns {
			if len(c.Statuses) > 0 {
				lanes = append(lanes, statusID(c.Statuses[0]))
			}
		}
		if len(lanes) < 2 {
			return
		}
		is := &DSIssue{
			ID: strconv.Itoa(nextID), Key: key, ProjectKey: b.ProjectKey, BoardID: b.ID,
			TypeID:  typeIDs[rnd(len(typeIDs))],
			Summary: archiveTitles[rnd(len(archiveTitles))],
			Rank:    rankFor(5000 + nextID),
		}
		nextID++
		t := day(createdAgo, 9)
		is.Created = t
		mode := rnd(100) // < 12 handed on mid-way, < 22 picked up from someone else
		first, other := owner, others[rnd(len(others))]
		if mode >= 12 && mode < 22 {
			first = other
		}
		change := func(at time.Time, field, from, to string) {
			is.Changelog = append(is.Changelog, DSChange{ID: strconv.Itoa(nextChange), At: at, FieldID: field, Field: field, From: from, To: to})
			nextChange++
		}
		change(t, "assignee", "", first)
		cur := first
		for i := 1; i < len(lanes); i++ {
			hours := 4 + rnd(24*(2+i%3)) // a few hours to a few days per column
			t = t.Add(time.Duration(hours) * time.Hour)
			change(t, "status", lanes[i-1], lanes[i])
			if i == 1 && cur != owner { // picked up as work starts
				change(t.Add(time.Hour), "assignee", cur, owner)
				cur = owner
			}
			if i == 2 && mode < 12 { // handed on during review
				change(t.Add(2*time.Hour), "assignee", cur, other)
				cur = other
			}
		}
		is.StatusID = lanes[len(lanes)-1]
		is.Assignee = cur
		is.Resolved = t
		is.Updated = t
		if rnd(3) == 0 {
			is.Comments = append(is.Comments, DSComment{ID: strconv.Itoa(nextComment), At: is.Created.Add(26 * time.Hour), Author: owner})
			nextComment++
		}
		ds.Issues = append(ds.Issues, is)
	}

	for bi := range ds.Boards {
		b := ds.Boards[bi]
		next, ok := nextKey[b.ProjectKey]
		if !ok {
			continue
		}
		var people []string
		seen := map[string]bool{}
		for _, is := range ds.Issues {
			if is.BoardID == b.ID && is.Assignee != "" && !seen[is.Assignee] {
				seen[is.Assignee] = true
				people = append(people, is.Assignee)
			}
		}
		if len(people) < 2 {
			continue
		}
		for _, p := range people {
			var others []string
			for _, q := range people {
				if q != p {
					others = append(others, q)
				}
			}
			n := 30 + rnd(25)
			for k := 0; k < n; k++ {
				ago := ArchiveLastDay + 14 + rnd(ArchiveFirstDay-ArchiveLastDay-14)
				add(b, b.ProjectKey+"-"+strconv.Itoa(next), p, others, ago)
				next++
			}
		}
		nextKey[b.ProjectKey] = next
	}
	// One person also worked on another board, so "All of Jira" finds more than the board does.
	for bi := range ds.Boards {
		b := ds.Boards[bi]
		if b.ProjectKey != "WEB" {
			continue
		}
		next := nextKey["WEB"]
		var others []string
		for _, is := range ds.Issues {
			if is.BoardID == b.ID && is.Assignee != "" && is.Assignee != ArchiveCrossProject && len(others) < 3 {
				others = append(others, is.Assignee)
			}
		}
		if len(others) == 0 {
			break
		}
		for k := 0; k < 8; k++ {
			add(b, "WEB-"+strconv.Itoa(next), ArchiveCrossProject, others, ArchiveLastDay+14+rnd(200))
			next++
		}
		break
	}
}

var archiveTitles = []string{
	"Recipe import from a pasted URL", "Shopping list groups by supermarket aisle", "Tablet two-column layout for steps",
	"Rate limit the recipe search API client", "Spike: on-device ingredient recognition", "Migrate image cache to the new CDN",
	"Leftovers suggestions from the fridge list", "Push reminder when a timer ends on the watch", "Paywall copy for the family plan",
	"Accessibility labels on the planner grid", "Serving size slider snaps to whole numbers", "Allergen badges on recipe cards",
	"Retry uploads of meal photos on flaky networks", "Sort saved recipes by cooking time", "Localise measurement units for the UK",
	"Fix double-counted calories in snacks", "Planner drag handle too small on phones", "Cache the weekly plan for offline use",
	"Checkout shows the wrong delivery slot", "Gift card balance after partial refund", "Coupon field accepts expired codes",
	"Order history pagination skips a page", "Address autocomplete for new postcodes", "Basket badge count lags behind",
}
