package view

import (
	"reflect"
	"testing"
	"time"

	"github.com/crueber/cuisle/internal/model"
)

// handedOffBy (ux-spec §5.3): who held a ticket and handed it on, however long ago, oldest holder first, never the
// current assignee and never "unassigned".
func TestHandedOffBy(t *testing.T) {
	start := time.Date(2026, 11, 4, 0, 0, 0, 0, time.UTC)
	at := func(day int) time.Time { return start.AddDate(0, 0, day) }
	ch := func(day int, from, to string) model.AssigneeChange {
		return model.AssigneeChange{At: at(day), From: from, To: to}
	}
	cases := []struct {
		name    string
		changes []model.AssigneeChange
		current string
		want    []string
	}{
		{"never reassigned", []model.AssigneeChange{ch(-30, "", "a")}, "a", []string{}},
		{"handed on", []model.AssigneeChange{ch(-30, "", "a"), ch(3, "a", "b")}, "b", []string{"a"}},
		{"handed on long ago", []model.AssigneeChange{ch(-300, "", "a"), ch(-200, "a", "b")}, "b", []string{"a"}},
		{"a chain, oldest holder first", []model.AssigneeChange{ch(1, "a", "b"), ch(2, "b", "c")}, "c", []string{"a", "b"}},
		{"handed back is not handed off", []model.AssigneeChange{ch(1, "a", "b"), ch(2, "b", "a")}, "a", []string{"b"}},
		{"held twice, listed once", []model.AssigneeChange{ch(-9, "a", "b"), ch(1, "b", "a"), ch(2, "a", "c")}, "c", []string{"a", "b"}},
		{"dropped to unassigned", []model.AssigneeChange{ch(1, "a", "")}, "", []string{"a"}},
		{"unassigned is no one", []model.AssigneeChange{ch(1, "", "a")}, "a", []string{}},
		{"no changes", nil, "a", []string{}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := handedOffBy(c.changes, c.current)
			if got == nil || !reflect.DeepEqual(got, c.want) {
				t.Errorf("handedOffBy = %#v, want %#v", got, c.want)
			}
		})
	}
}
