package app_test

// The rail's last shuffle time (ux-spec §2.2, migration 0013): with Reshuffle daily on, the first view of a new day's
// order records when it was shown, the Shuffle button records its own time, and switching the mode clears it.

import (
	"testing"
	"time"
)

func TestShuffledAt_FirstViewOfTheDayShuffleAndModeSwitch(t *testing.T) {
	ta := newTestApp(t)
	id := ta.scrumStandup()
	ms := func() int64 { return ta.Clock.Now().UnixMilli() }

	if got := ta.view(id).ShuffledAt; got != 0 {
		t.Fatalf("Reshuffle daily off: ShuffledAt = %d, want 0", got)
	}

	_, err := ta.Svc.Config.Update(ctx, id, standupPatch{ReshuffleDaily: ptr(true)})
	noErr(t, err, "Update(reshuffleDaily on)")
	first := ms()
	if got := ta.view(id).ShuffledAt; got != first {
		t.Errorf("first view after switching on: ShuffledAt = %d, want now %d", got, first)
	}
	ta.Clock.Advance(2 * time.Hour)
	if got := ta.view(id).ShuffledAt; got != first {
		t.Errorf("a later view the same day: ShuffledAt = %d, want the first view's %d", got, first)
	}

	ta.Clock.Advance(10 * time.Minute)
	_, err = ta.Svc.Config.SortSpeakers(ctx, id, "shuffle")
	noErr(t, err, "SortSpeakers(shuffle)")
	pressed := ms()
	if got := ta.view(id).ShuffledAt; got != pressed {
		t.Errorf("after Shuffle: ShuffledAt = %d, want the press %d", got, pressed)
	}

	ta.Clock.Advance(24 * time.Hour)
	next := ms()
	if got := ta.view(id).ShuffledAt; got != next {
		t.Errorf("the next day's first view: ShuffledAt = %d, want %d", got, next)
	}

	_, err = ta.Svc.Config.Update(ctx, id, standupPatch{ReshuffleDaily: ptr(false)})
	noErr(t, err, "Update(reshuffleDaily off)")
	if got := ta.view(id).ShuffledAt; got != 0 {
		t.Errorf("Reshuffle daily off again: ShuffledAt = %d, want 0", got)
	}
	ta.Clock.Advance(time.Minute)
	_, err = ta.Svc.Config.Update(ctx, id, standupPatch{ReshuffleDaily: ptr(true)})
	noErr(t, err, "Update(reshuffleDaily on again)")
	if got := ta.view(id).ShuffledAt; got != ms() {
		t.Errorf("switched on again the same day: ShuffledAt = %d, want now %d (switching clears it)", got, ms())
	}
}
