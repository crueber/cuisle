package jira

// History search (docs/features/history/PLAN.md §2.3): the JQL for board and site scope, past periods, and refusals.

import (
	"testing"

	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/source"
)

func TestPlanHistory_BoardSiteAndPastPeriods(t *testing.T) {
	defer wp19Guard(t)
	a := wp19PlanAdapter(t)
	board := wp19Board("kanban", map[string]any{"filterId": 9001, "subQuery": "fixVersion in unreleasedVersions()"})
	for _, c := range []struct {
		name string
		in   source.HistoryPlanInput
		want string
	}{
		{"board, the last week", source.HistoryPlanInput{Board: board, ExtraFilter: " labels = mobile ", AccountID: "u-iris", FromDays: 6},
			`filter = 9001 AND assignee WAS "u-iris" DURING (startOfDay(-7d), endOfDay()) AND (updated >= -7d OR statusCategory != Done) AND (fixVersion in unreleasedVersions()) AND (labels = mobile) ORDER BY updated DESC`},
		{"board, the month before last", source.HistoryPlanInput{Board: board, AccountID: "u-iris", FromDays: 59, ToDays: 30},
			`filter = 9001 AND assignee WAS "u-iris" DURING (startOfDay(-60d), endOfDay(-30d)) AND (updated >= -60d OR statusCategory != Done) AND (fixVersion in unreleasedVersions()) ORDER BY updated DESC`},
		{"all of Jira drops the board and its filters", source.HistoryPlanInput{Board: board, ExtraFilter: "labels = mobile", Site: true, AccountID: "u-iris", FromDays: 364},
			`assignee WAS "u-iris" DURING (startOfDay(-365d), endOfDay()) AND (updated >= -365d OR statusCategory != Done) ORDER BY updated DESC`},
	} {
		t.Run(c.name, func(t *testing.T) {
			q, err := a.PlanHistory(c.in)
			if err != nil {
				t.Fatalf("PlanHistory: %v", err)
			}
			if q.Expr != c.want || q.Role != model.RoleHistory || q.Name != "history" || q.Limit != 0 || q.Count {
				t.Errorf("got %+v\nwant expr %s, role history, no limit or count", q, c.want)
			}
		})
	}
	for _, bad := range []source.HistoryPlanInput{
		{Board: board, AccountID: "", FromDays: 6},
		{Board: board, AccountID: `u-"x`, FromDays: 6},
		{Board: board, AccountID: "u-iris", FromDays: 3, ToDays: 6},
	} {
		if _, err := a.PlanHistory(bad); !apperr.Is(err, apperr.Validation) {
			t.Errorf("PlanHistory(%+v) err = %v, want validation", bad, err)
		}
	}
}
