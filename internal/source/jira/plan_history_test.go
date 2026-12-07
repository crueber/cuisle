package jira

// History search (docs/features/history/PLAN.md §2.3): the site-wide JQL, past periods, and refusals.

import (
	"testing"

	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/source"
)

func TestPlanHistory_SiteWideAndPastPeriods(t *testing.T) {
	defer wp19Guard(t)
	a := wp19PlanAdapter(t)
	for _, c := range []struct {
		name string
		in   source.HistoryPlanInput
		want string
	}{
		{"the last week", source.HistoryPlanInput{AccountID: "u-iris", FromDays: 6},
			`assignee WAS "u-iris" DURING (startOfDay(-7d), endOfDay()) AND (updated >= -7d OR statusCategory != Done) ORDER BY updated DESC`},
		{"the month before last", source.HistoryPlanInput{AccountID: "u-iris", FromDays: 59, ToDays: 30},
			`assignee WAS "u-iris" DURING (startOfDay(-60d), endOfDay(-30d)) AND (updated >= -60d OR statusCategory != Done) ORDER BY updated DESC`},
		{"the last year", source.HistoryPlanInput{AccountID: "u-iris", FromDays: 364},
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
		{AccountID: "", FromDays: 6},
		{AccountID: `u-"x`, FromDays: 6},
		{AccountID: "u-iris", FromDays: 3, ToDays: 6},
	} {
		if _, err := a.PlanHistory(bad); !apperr.Is(err, apperr.Validation) {
			t.Errorf("PlanHistory(%+v) err = %v, want validation", bad, err)
		}
	}
}
