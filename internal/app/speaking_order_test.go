package app_test

// The speaking order dragged in the Sync up rail (ux-spec §2.2): ConfigService.SetSpeakingOrder. With Reshuffle daily
// off it is the standing order Configure shows; with it on it holds for today only and the next day reshuffles.

import (
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/crueber/cuisle/internal/pulse"
	"github.com/crueber/cuisle/internal/view"
)

// railIDs is the rail's draggable people: included speakers that are not Unassigned, top to bottom.
func railIDs(v view.StandupView) []string {
	var out []string
	for _, s := range v.Speakers {
		if s.Included && !s.Unassigned {
			out = append(out, s.ID)
		}
	}
	return out
}

func reversed(ids []string) []string {
	out := slices.Clone(ids)
	slices.Reverse(out)
	return out
}

func TestSetSpeakingOrder_ReshuffleOff_IsTheStandingOrder(t *testing.T) {
	ta := newTestApp(t)
	id := ta.scrumStandup()
	before := railIDs(ta.view(id))
	if len(before) < 3 {
		t.Fatalf("the synced board has %d speakers, need at least 3", len(before))
	}
	want := reversed(before)
	ack, err := ta.Svc.Config.SetSpeakingOrder(ctx, id, want)
	noErr(t, err, "SetSpeakingOrder")
	if ack.NeedsSync {
		t.Errorf("a speaking order is view-only, ack = %+v", ack)
	}
	if got := railIDs(ta.view(id)); !reflect.DeepEqual(got, want) {
		t.Errorf("rail after the drag = %v, want %v", got, want)
	}
	var configured []string
	for _, acc := range speakerIDs(ta.config(id)) {
		if slices.Contains(want, acc) {
			configured = append(configured, acc)
		}
	}
	if !reflect.DeepEqual(configured, want) {
		t.Errorf("Configure › Speakers order = %v, want %v", configured, want)
	}
	ta.Clock.Advance(24 * time.Hour)
	if got := railIDs(ta.view(id)); !reflect.DeepEqual(got, want) {
		t.Errorf("rail the next day = %v, want the standing order %v", got, want)
	}
}

func TestSetSpeakingOrder_ReshuffleOn_HoldsForTodayOnly(t *testing.T) {
	ta := newTestApp(t)
	id := ta.scrumStandup()
	_, err := ta.Svc.Config.Update(ctx, id, standupPatch{ReshuffleDaily: ptr(true)})
	noErr(t, err, "Update(reshuffleDaily)")
	positions := speakerIDs(ta.config(id))
	shuffled := railIDs(ta.view(id))
	want := reversed(shuffled)

	_, err = ta.Svc.Config.SetSpeakingOrder(ctx, id, want)
	noErr(t, err, "SetSpeakingOrder")
	if got := railIDs(ta.view(id)); !reflect.DeepEqual(got, want) {
		t.Errorf("rail after the drag = %v, want %v", got, want)
	}
	if got := speakerIDs(ta.config(id)); !reflect.DeepEqual(got, positions) {
		t.Errorf("Configure order changed with Reshuffle daily on: %v → %v", positions, got)
	}

	ta.Clock.Advance(24 * time.Hour)
	tomorrow := ta.Clock.Now().In(ta.Clock.Location()).Format("2006-01-02")
	var included []string
	for _, acc := range positions {
		if slices.Contains(shuffled, acc) {
			included = append(included, acc)
		}
	}
	if got, want := railIDs(ta.view(id)), pulse.Shuffle(included, pulse.DailySeed(id, tomorrow)); !reflect.DeepEqual(got, want) {
		t.Errorf("rail the next day = %v, want the day's own shuffle %v", got, want)
	}
}
