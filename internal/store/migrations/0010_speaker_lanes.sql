-- 0010: lanes a speaker also sees in full (ux-spec §5.3 "Lanes a person sees in full"; data-model.md §2.1
-- standup_speaker_lane). A person view shows the speaker's own tickets plus every ticket in these working lanes,
-- whoever it's assigned to. Forward-only, additive: a new configuration table, no record row touched.
--
-- Both parents cascade: removing the speaker, or deleting a custom lane, removes its rows (DeleteLane needs no extra
-- step), and the composite foreign key to standup_lane means only a live working lane of the same standup can be named.
CREATE TABLE standup_speaker_lane (
  standup_id INTEGER NOT NULL,
  account_id TEXT    NOT NULL,
  lane       TEXT    NOT NULL,
  PRIMARY KEY (standup_id, account_id, lane),
  FOREIGN KEY (standup_id, account_id) REFERENCES standup_speaker(standup_id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (standup_id, lane) REFERENCES standup_lane(standup_id, lane) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX standup_speaker_lane_lane ON standup_speaker_lane(standup_id, lane);
