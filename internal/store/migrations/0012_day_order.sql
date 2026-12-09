-- 0012: today's speaking order set by dragging people in the Sync up rail while Reshuffle daily is on (ux-spec §2.2;
-- data-model.md §2.3). A JSON array of account ids, valid only for shuffle_date (the local day the seed belongs to), so
-- the next day reshuffles as before. NULL = no order set today. With Reshuffle daily off a drag rewrites
-- standup_speaker.position instead and this stays NULL. Forward-only, additive: no record row is changed or dropped.
ALTER TABLE standup_settings ADD COLUMN shuffle_order TEXT CHECK (shuffle_order IS NULL OR json_valid(shuffle_order));
