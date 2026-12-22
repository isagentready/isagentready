-- D1 schema, version 20: drop the index of all scans by update time.
--
-- No query needs this index. The list of A2A tasks was its only reader, and
-- that query is gone. The sweep of stale scans also sorts on `updated_at`,
-- but the partial index `scans_active_index` covers it. The planner chose this
-- index for the sweep only with the statistics of a table that had more active
-- than finished scans. With old statistics, that choice reads the full history.
-- Each write of `updated_at` also wrote this index, 3 times for each scan.

DROP INDEX scans_updated_at_index;
