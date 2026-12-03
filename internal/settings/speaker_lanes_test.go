package settings

// Lanes a speaker sees in full (ux-spec §5.3, §9.4 Speakers; data-model.md §2.1 standup_speaker_lane, migration 0010).

import (
	"reflect"
	"slices"
	"testing"

	"github.com/crueber/cuisle/internal/apperr"
)

func (e *w17Env) speakerLanes(id int64, acc string) []string {
	e.t.Helper()
	eff, err := e.s.Effective(e.ctx, id)
	if err != nil {
		e.t.Fatalf("Effective: %v", err)
	}
	for _, sp := range eff.Speakers {
		if sp.AccountID == acc {
			return sp.Lanes
		}
	}
	e.t.Fatalf("speaker %s not in the effective config", acc)
	return nil
}

func TestSetSpeakerLanes_StoresInWalkOrderBumpsRevAndMarksTouched(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	before := e.rev(id)
	// walk order is qa, review, prog, todo: the list comes back in that order whatever order it was sent in
	ack, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-b", []string{"todo", "qa"})
	if err != nil {
		t.Fatalf("SetSpeakerLanes: %v", err)
	}
	if ack.Rev != before+1 || e.rev(id) != before+1 {
		t.Errorf("rev = %d (ack %d), want %d", e.rev(id), ack.Rev, before+1)
	}
	if got := e.speakerLanes(id, "acc-b"); !reflect.DeepEqual(got, []string{"qa", "todo"}) {
		t.Errorf("lanes = %v, want [qa todo] (walk order)", got)
	}
	if got := e.speakerLanes(id, "acc-a"); got == nil || len(got) != 0 {
		t.Errorf("another speaker's lanes = %#v, want an empty, non-nil list", got)
	}
	if touched := e.int(`SELECT user_touched FROM standup_speaker WHERE standup_id = ? AND account_id = 'acc-b'`, id); touched != 1 {
		t.Error("user_touched = 0: a speaker kept for their lanes must never be auto-pruned")
	}
	if e.needsSync(id) {
		t.Error("needs_sync set: lanes are display only")
	}

	// replacing, then clearing
	if _, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-b", []string{"review"}); err != nil {
		t.Fatal(err)
	}
	if got := e.speakerLanes(id, "acc-b"); !reflect.DeepEqual(got, []string{"review"}) {
		t.Errorf("after replace = %v, want [review]", got)
	}
	if _, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-b", []string{}); err != nil {
		t.Fatal(err)
	}
	if got := e.speakerLanes(id, "acc-b"); len(got) != 0 {
		t.Errorf("after clear = %v, want none", got)
	}
}

func TestSetSpeakerLanes_RefusesNonWorkingDuplicateAndUnknownLanes(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	for _, bad := range [][]string{{"done"}, {"backlog"}, {"hidden"}, {"qa", "qa"}, {"c9"}, {"nope"}} {
		_, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-a", bad)
		w17RequireCode(t, err, apperr.Validation)
	}
	_, err := e.s.SetSpeakerLanes(e.ctx, id, "nobody", []string{"qa"})
	w17RequireCode(t, err, apperr.NotFound)
	_, err = e.s.SetSpeakerLanes(e.ctx, 999, "acc-a", []string{"qa"})
	w17RequireCode(t, err, apperr.NotFound)
	if n := e.int(`SELECT count(*) FROM standup_speaker_lane`); n != 0 {
		t.Errorf("%d rows written by refused calls", n)
	}
}

func TestSpeakerLanes_FollowCustomLanesAndGoWithDeleteAndRemove(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	design, _, err := e.s.CreateLane(e.ctx, id, "Design", "")
	if err != nil {
		t.Fatalf("CreateLane: %v", err)
	}
	if _, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-a", []string{design, "qa"}); err != nil {
		t.Fatalf("SetSpeakerLanes with a custom lane: %v", err)
	}
	if got := e.speakerLanes(id, "acc-a"); !reflect.DeepEqual(got, []string{"qa", design}) {
		t.Errorf("lanes = %v, want [qa %s] (a new lane walks last)", got, design)
	}
	if _, err := e.s.DeleteLane(e.ctx, id, design, ""); err != nil {
		t.Fatalf("DeleteLane: %v", err)
	}
	if got := e.speakerLanes(id, "acc-a"); !reflect.DeepEqual(got, []string{"qa"}) {
		t.Errorf("after deleting %s = %v, want [qa]", design, got)
	}
	if _, err := e.s.RemoveSpeaker(e.ctx, id, "acc-a"); err != nil {
		t.Fatalf("RemoveSpeaker: %v", err)
	}
	if n := e.int(`SELECT count(*) FROM standup_speaker_lane WHERE standup_id = ?`, id); n != 0 {
		t.Errorf("%d lane rows left after the speaker was removed", n)
	}
}

func TestDuplicate_CopiesSpeakerLanes(t *testing.T) {
	e := newW17(t)
	id := e.speakerSetup()
	if _, err := e.s.SetSpeakerLanes(e.ctx, id, "acc-c", []string{"review", "qa"}); err != nil {
		t.Fatal(err)
	}
	cp, err := e.s.Duplicate(e.ctx, id)
	if err != nil {
		t.Fatalf("Duplicate: %v", err)
	}
	if got := e.speakerLanes(cp, "acc-c"); !reflect.DeepEqual(got, []string{"qa", "review"}) {
		t.Errorf("copy's lanes = %v, want [qa review]", got)
	}
	// the copies are independent
	if _, err := e.s.SetSpeakerLanes(e.ctx, cp, "acc-c", nil); err != nil {
		t.Fatal(err)
	}
	if got := e.speakerLanes(id, "acc-c"); len(got) != 2 {
		t.Errorf("clearing the copy changed the original: %v", got)
	}
}

// CopySettingsFrom rewrites the target's lane order and limits; it must not wipe what the target's speakers see in
// full (standup_speaker_lane cascades from standup_lane, so a delete-and-reinsert of the lanes would clear it).
func TestCopySettingsFrom_KeepsSpeakerLanes(t *testing.T) {
	e := newW17(t)
	from := e.speakerSetup()
	to := e.speakerSetup()
	design, _, err := e.s.CreateLane(e.ctx, to, "Design", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.SetSpeakerLanes(e.ctx, to, "acc-a", []string{"qa", design}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.SetWalkOrder(e.ctx, from, []string{"todo", "prog", "review", "qa"}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.CopySettingsFrom(e.ctx, to, from); err != nil {
		t.Fatalf("CopySettingsFrom: %v", err)
	}
	got := e.speakerLanes(to, "acc-a")
	if len(got) != 2 || !slices.Contains(got, "qa") || !slices.Contains(got, design) {
		t.Errorf("speaker lanes after CopySettingsFrom = %v, want qa and %s kept", got, design)
	}
}
