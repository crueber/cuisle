package jira

import (
	"strconv"
	"strings"

	"github.com/crueber/cuisle/internal/apperr"
	"github.com/crueber/cuisle/internal/model"
	"github.com/crueber/cuisle/internal/source"
)

// PlanHistory builds the History search (docs/features/history/PLAN.md §2.3; jira-sync §2.16):
//
//	[filter = F AND] assignee WAS "<id>" DURING (startOfDay(-Nd), endOfDay([-Md]))
//	  AND (updated >= -Nd OR statusCategory != Done) [AND (K)] [AND (X)] ORDER BY updated DESC
//
// WAS also matches a ticket finished long before the period and still assigned to the person. Anything worked on in the
// period was updated in or after it, and an open ticket counts even when idle, so `(updated >= -Nd OR statusCategory !=
// Done)` keeps the result near the period without losing either; the core filters exactly. Relative days, never absolute dates: Jira reads absolute JQL dates in the user's profile timezone. One extra
// day at the far end absorbs the difference between Jira's and the user's local midnight. UAT: confirm the WAS … DURING
// form on the real /search/jql (it is the one query the fake cannot vouch for).
func (a *Adapter) PlanHistory(in source.HistoryPlanInput) (source.Query, error) {
	acc := strings.TrimSpace(in.AccountID)
	if acc == "" || strings.ContainsAny(acc, "\"\\") {
		return source.Query{}, apperr.Validationf("person", "Pick someone to show their history.")
	}
	if in.FromDays < in.ToDays || in.ToDays < 0 {
		return source.Query{}, apperr.Validationf("period", "That period is not valid.")
	}
	from := in.FromDays + 1
	end := "endOfDay()"
	if in.ToDays > 0 {
		end = "endOfDay(-" + strconv.Itoa(in.ToDays) + "d)"
	}
	clause := `assignee WAS "` + acc + `" DURING (startOfDay(-` + strconv.Itoa(from) + `d), ` + end + `) AND (updated >= -` + strconv.Itoa(from) + `d OR statusCategory != Done)`
	if !in.Site {
		filter, err := filterIDText(in.Board.Board.Meta["filterId"])
		if err != nil {
			return source.Query{}, err
		}
		clause = "filter = " + filter + " AND " + clause
		if sub := metaText(in.Board.Board.Meta, "subQuery"); sub != "" {
			clause += " AND (" + sub + ")"
		}
		if extra := strings.TrimSpace(in.ExtraFilter); extra != "" {
			clause += " AND (" + extra + ")"
		}
	}
	return source.Query{Name: "history", Role: model.RoleHistory, Expr: clause + " ORDER BY updated DESC"}, nil
}

var _ source.HistoryPlanner = (*Adapter)(nil)
