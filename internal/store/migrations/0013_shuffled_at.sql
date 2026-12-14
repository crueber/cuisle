-- 0013: when the speaking order was last shuffled, for the Sync up rail's "Shuffled Dec 14th, 02:11p" under Speaking
-- order (ux-spec §2.2; data-model.md §2.3). Unix ms. With Reshuffle daily on it is set by the Shuffle button, and on a
-- new local day by the first view that shows that day's order (StandupService views, settings.MarkShuffleShown).
-- Switching Reshuffle daily clears it; NULL = not shuffled yet. Not configuration: it is not in config_json and never
-- adds a config history row. Forward-only, additive: no record row is changed or dropped.
ALTER TABLE standup_settings ADD COLUMN shuffled_at INTEGER;
