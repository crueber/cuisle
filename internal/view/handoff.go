package view

import (
	"slices"

	"github.com/crueber/cuisle/internal/model"
)

// handedOffBy lists the people who held a ticket and handed it on, in the order they first appear in its assignee
// changes (oldest first). The current assignee is never listed, so someone who handed it on and got it back is not;
// unassigned ("") is not a person. Never nil.
func handedOffBy(changes []model.AssigneeChange, current string) []string {
	out := []string{}
	for _, c := range changes {
		if c.From != "" && c.From != c.To && c.From != current && !slices.Contains(out, c.From) {
			out = append(out, c.From)
		}
	}
	return out
}
