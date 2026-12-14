package settings

// The speaking order dragged in the Sync up rail (ux-spec §2.2; data-model.md §2.3, migration 0012). The roster is
// a(0, in) b(1, in) c(2, out) d(3, in).

import (
	"reflect"
	"testing"
	"time"
)

func TestSetSpeakingOrder_ReshuffleOff_RewritesPositionsAroundExcludedSpeakers(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	before := e.rev(id)

	// d first, then a; b is left out (it follows), c is excluded and "zz" unknown (both ignored)
	ack, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-d", "zz", "acc-c", "acc-a", "acc-d"}, "2026-11-23", 99)
	if err != nil {
		t.Fatalf("SetSpeakingOrder: %v", err)
	}
	e.assertAck(id, before, ack)
	if got, want := e.accounts(id), []string{"acc-d", "acc-a", "acc-c", "acc-b"}; !reflect.DeepEqual(got, want) {
		t.Errorf("order = %v, want %v (the excluded speaker keeps its slot)", got, want)
	}
	e.assertDense(id)
	if !e.isNull(`SELECT shuffle_order FROM standup_settings WHERE standup_id = ?`, id) {
		t.Error("shuffle_order set with reshuffle_daily off")
	}
	cfg, err := e.s.Effective(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ShuffleOrder != nil {
		t.Errorf("Effective.ShuffleOrder = %v, want nil", cfg.ShuffleOrder)
	}
}

func TestSetSpeakingOrder_ReshuffleOn_StoresTodaysOrderOnlyAndKeepsPositions(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	e.exec(`UPDATE standup_settings SET reshuffle_daily = 1, shuffle_seed = 7, shuffle_date = '2026-11-20' WHERE standup_id = ?`, id)
	positions := e.accounts(id)
	before := e.rev(id)

	ack, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-d", "acc-b", "acc-a"}, "2026-11-23", 99)
	if err != nil {
		t.Fatalf("SetSpeakingOrder: %v", err)
	}
	e.assertAck(id, before, ack)
	if !reflect.DeepEqual(e.accounts(id), positions) {
		t.Errorf("positions changed with reshuffle_daily on: %v → %v", positions, e.accounts(id))
	}
	if got := e.str(`SELECT shuffle_order FROM standup_settings WHERE standup_id = ?`, id); got != `["acc-d","acc-b","acc-a"]` {
		t.Errorf("shuffle_order = %s", got)
	}
	if got := e.str(`SELECT shuffle_date FROM standup_settings WHERE standup_id = ?`, id); got != "2026-11-23" {
		t.Errorf("shuffle_date = %q, want today", got)
	}
	if got := e.int(`SELECT shuffle_seed FROM standup_settings WHERE standup_id = ?`, id); got != 99 {
		t.Errorf("shuffle_seed = %d, want today's seed 99 (the stored one was another day's)", got)
	}
	cfg, err := e.s.Effective(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"acc-d", "acc-b", "acc-a"}; !reflect.DeepEqual(cfg.ShuffleOrder, want) {
		t.Errorf("Effective.ShuffleOrder = %v, want %v", cfg.ShuffleOrder, want)
	}

	// a second drag the same day keeps today's seed (a Shuffle-button seed survives a drag)
	if _, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-a", "acc-d"}, "2026-11-23", 55); err != nil {
		t.Fatal(err)
	}
	if got := e.int(`SELECT shuffle_seed FROM standup_settings WHERE standup_id = ?`, id); got != 99 {
		t.Errorf("shuffle_seed = %d, want 99 kept", got)
	}
	if got := e.str(`SELECT shuffle_order FROM standup_settings WHERE standup_id = ?`, id); got != `["acc-a","acc-d"]` {
		t.Errorf("shuffle_order = %s", got)
	}
}

func TestSetSpeakingOrder_ReshuffleOn_EmptyOrderIsValidation(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	e.exec(`UPDATE standup_settings SET reshuffle_daily = 1 WHERE standup_id = ?`, id)
	_, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-c", "zz"}, "2026-11-23", 1)
	w17RequireValidation(t, err, "order")
}

func TestSpeakingOrder_ClearedByShuffleAndByTurningReshuffleOff(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	e.exec(`UPDATE standup_settings SET reshuffle_daily = 1 WHERE standup_id = ?`, id)
	order := func() bool { return !e.isNull(`SELECT shuffle_order FROM standup_settings WHERE standup_id = ?`, id) }

	if _, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-b", "acc-a"}, "2026-11-23", 1); err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.s.SortSpeakers(e.ctx, id, "shuffle", nil, func() int64 { return 5 }); err != nil {
		t.Fatal(err)
	}
	if order() {
		t.Error("Shuffle kept the dragged order; a new shuffle replaces it")
	}

	if _, err := e.s.SetSpeakingOrder(e.ctx, id, []string{"acc-b", "acc-a"}, "2026-11-23", 1); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Update(e.ctx, id, Patch{Name: w17p("Renamed")}); err != nil {
		t.Fatal(err)
	}
	if !order() {
		t.Error("an unrelated edit cleared today's order")
	}
	if _, err := e.s.Update(e.ctx, id, Patch{ReshuffleDaily: w17p(false)}); err != nil {
		t.Fatal(err)
	}
	if order() {
		t.Error("turning Reshuffle daily off kept the dragged day order")
	}
}

// MarkShuffleShown (ux-spec §2.2, migration 0013): records the first view of a new day's order, once per day, only
// with Reshuffle daily on, without bumping rev.
func TestMarkShuffleShown(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	now := e.clk.Now()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	rev := e.rev(id)

	if at, err := e.s.MarkShuffleShown(e.ctx, id, day, now); err != nil || at != 0 {
		t.Fatalf("Reshuffle daily off: MarkShuffleShown = %d, %v; want 0, nil", at, err)
	}
	if !e.isNull(`SELECT shuffled_at FROM standup_settings WHERE standup_id = ?`, id) {
		t.Error("shuffled_at written with Reshuffle daily off")
	}

	e.exec(`UPDATE standup_settings SET reshuffle_daily = 1, shuffled_at = ? WHERE standup_id = ?`, day.Add(-time.Hour).UnixMilli(), id)
	if at, err := e.s.MarkShuffleShown(e.ctx, id, day, now); err != nil || at != now.UnixMilli() {
		t.Fatalf("yesterday's shuffle: MarkShuffleShown = %d, %v; want now %d", at, err, now.UnixMilli())
	}
	later := now.Add(time.Hour)
	if at, err := e.s.MarkShuffleShown(e.ctx, id, day, later); err != nil || at != now.UnixMilli() {
		t.Errorf("again the same day: MarkShuffleShown = %d, %v; want the first %d", at, err, now.UnixMilli())
	}
	if got := e.rev(id); got != rev {
		t.Errorf("rev = %d, want %d (the shuffle time is not configuration)", got, rev)
	}
	if _, err := e.s.MarkShuffleShown(e.ctx, 999, day, now); err == nil {
		t.Error("an unknown standup: want an error")
	}
}
