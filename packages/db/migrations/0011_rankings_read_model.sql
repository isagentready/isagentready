-- D1 schema, version 11: the read model of the public rankings pages.
--
-- A rankings page must not read every ranked website. D1 bills each row that
-- a statement reads, and `count(*)` or a sort without an index reads them
-- all (5 137 rows at the production count, measured). This migration adds
-- stored projections and indexes, so that the cost of a page view depends on
-- the page and on the size of its result, not on the size of the table:
--
-- 1. `ranking_score_counts`: the number of ranked websites per industry and
--    score. The totals, the statistics and the grade filter read at most 101
--    rows of it.
-- 2. `ranked_category_scores`: the category percentages of the ranked scan of
--    each website, with an index for the category sort.
-- 3. `website_trigrams` and `trigram_counts`: the three-character pieces of
--    each domain. The search reads the websites of its rarest piece.
-- 4. Indexes for each sort, with and without the industry filter.
--
-- A website is ranked when `latest_ranked_scan_id`, `latest_ranked_overall_score`
-- and `latest_ranked_inserted_at` are set (`Rankings` in packages/db).
--
-- The triggers keep the projections in the same statement as the change of
-- `websites`. The data conversion runs a migration with triggers after the
-- rows (d1-data-conversion.md, step 11), so the fill statements below then
-- read the complete copy. `packages/db/conversion/verify.sql` computes each
-- projection again and compares.
-- Design document: docs/architecture/rankings-pages.md.

-- ---------------------------------------------------------------------------
-- 1. Ranked websites per industry and score
--
-- `industry` is '' for all websites, else the stored industry name
-- (`websites.category`). A website without an industry counts only in ''.
-- ---------------------------------------------------------------------------

CREATE TABLE ranking_score_counts (
  industry TEXT NOT NULL,
  score INTEGER NOT NULL,
  websites INTEGER NOT NULL CHECK (websites >= 0),
  PRIMARY KEY (industry, score)
) WITHOUT ROWID;

INSERT INTO ranking_score_counts (industry, score, websites)
SELECT industry, score, count(*)
FROM (
  SELECT '' AS industry, latest_ranked_overall_score AS score
  FROM websites
  WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
    AND latest_ranked_inserted_at IS NOT NULL
  UNION ALL
  SELECT category, latest_ranked_overall_score
  FROM websites
  WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
    AND latest_ranked_inserted_at IS NOT NULL AND category IS NOT NULL AND category <> ''
)
GROUP BY industry, score;

CREATE TRIGGER websites_ranking_counts_after_insert AFTER INSERT ON websites
WHEN NEW.latest_ranked_scan_id IS NOT NULL AND NEW.latest_ranked_overall_score IS NOT NULL
  AND NEW.latest_ranked_inserted_at IS NOT NULL
BEGIN
  INSERT INTO ranking_score_counts (industry, score, websites)
  SELECT industry, NEW.latest_ranked_overall_score, 1
  FROM (SELECT '' AS industry UNION SELECT NEW.category)
  WHERE industry IS NOT NULL
  ON CONFLICT (industry, score) DO UPDATE SET websites = websites + 1;
END;

CREATE TRIGGER websites_ranking_counts_after_delete AFTER DELETE ON websites
WHEN OLD.latest_ranked_scan_id IS NOT NULL AND OLD.latest_ranked_overall_score IS NOT NULL
  AND OLD.latest_ranked_inserted_at IS NOT NULL
BEGIN
  UPDATE ranking_score_counts SET websites = websites - 1
  WHERE industry IN ('', coalesce(OLD.category, '')) AND score = OLD.latest_ranked_overall_score;
END;

CREATE TRIGGER websites_ranking_counts_after_update AFTER UPDATE OF
  latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_inserted_at, category
ON websites
BEGIN
  UPDATE ranking_score_counts SET websites = websites - 1
  WHERE OLD.latest_ranked_scan_id IS NOT NULL AND OLD.latest_ranked_overall_score IS NOT NULL
    AND OLD.latest_ranked_inserted_at IS NOT NULL
    AND industry IN ('', coalesce(OLD.category, '')) AND score = OLD.latest_ranked_overall_score;
  INSERT INTO ranking_score_counts (industry, score, websites)
  SELECT industry, NEW.latest_ranked_overall_score, 1
  FROM (SELECT '' AS industry UNION SELECT NEW.category)
  WHERE industry IS NOT NULL AND NEW.latest_ranked_scan_id IS NOT NULL
    AND NEW.latest_ranked_overall_score IS NOT NULL AND NEW.latest_ranked_inserted_at IS NOT NULL
  ON CONFLICT (industry, score) DO UPDATE SET websites = websites + 1;
END;

-- ---------------------------------------------------------------------------
-- 2. Category percentages of the ranked scan of each website
--
-- One row per category row of the ranked scan. The percentage uses the
-- expression of `ranking_website_order/3`. The other columns copy the sort
-- keys of the website, so the category sort reads one index in order.
-- ---------------------------------------------------------------------------

CREATE TABLE ranked_category_scores (
  website_id TEXT NOT NULL,
  category TEXT NOT NULL,
  percentage REAL NOT NULL,
  industry TEXT,
  overall_score INTEGER NOT NULL,
  completed_at INTEGER,
  scan_id TEXT NOT NULL,
  domain TEXT NOT NULL,
  PRIMARY KEY (website_id, category)
) WITHOUT ROWID;

CREATE INDEX ranked_category_scores_sort_index
  ON ranked_category_scores (category, percentage DESC, overall_score DESC, completed_at DESC,
    scan_id DESC, domain);
CREATE INDEX ranked_category_scores_industry_sort_index
  ON ranked_category_scores (category, industry, percentage DESC, overall_score DESC,
    completed_at DESC, scan_id DESC, domain);

INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
  completed_at, scan_id, domain)
SELECT w.id, c.category,
  CASE WHEN c.max_score > 0 THEN c.score * 100.0 / c.max_score ELSE 0 END,
  w.category, w.latest_ranked_overall_score, w.latest_ranked_completed_at,
  w.latest_ranked_scan_id, w.domain
FROM websites AS w
JOIN scan_categories AS c ON c.scan_id = w.latest_ranked_scan_id
WHERE w.latest_ranked_scan_id IS NOT NULL AND w.latest_ranked_overall_score IS NOT NULL
  AND w.latest_ranked_inserted_at IS NOT NULL;

CREATE TRIGGER websites_category_scores_after_insert AFTER INSERT ON websites
WHEN NEW.latest_ranked_scan_id IS NOT NULL AND NEW.latest_ranked_overall_score IS NOT NULL
  AND NEW.latest_ranked_inserted_at IS NOT NULL
BEGIN
  INSERT OR REPLACE INTO ranked_category_scores (website_id, category, percentage, industry,
    overall_score, completed_at, scan_id, domain)
  SELECT NEW.id, c.category,
    CASE WHEN c.max_score > 0 THEN c.score * 100.0 / c.max_score ELSE 0 END,
    NEW.category, NEW.latest_ranked_overall_score, NEW.latest_ranked_completed_at,
    NEW.latest_ranked_scan_id, NEW.domain
  FROM scan_categories AS c WHERE c.scan_id = NEW.latest_ranked_scan_id;
END;

CREATE TRIGGER websites_category_scores_after_delete AFTER DELETE ON websites
BEGIN
  DELETE FROM ranked_category_scores WHERE website_id = OLD.id;
END;

CREATE TRIGGER websites_category_scores_after_update AFTER UPDATE OF
  latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
  latest_ranked_inserted_at, category, domain
ON websites
BEGIN
  DELETE FROM ranked_category_scores WHERE website_id = OLD.id;
  INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
    completed_at, scan_id, domain)
  SELECT NEW.id, c.category,
    CASE WHEN c.max_score > 0 THEN c.score * 100.0 / c.max_score ELSE 0 END,
    NEW.category, NEW.latest_ranked_overall_score, NEW.latest_ranked_completed_at,
    NEW.latest_ranked_scan_id, NEW.domain
  FROM scan_categories AS c
  WHERE c.scan_id = NEW.latest_ranked_scan_id AND NEW.latest_ranked_overall_score IS NOT NULL
    AND NEW.latest_ranked_inserted_at IS NOT NULL;
END;

-- A category row that arrives after the scan became the ranked scan of its
-- website. The completion batch writes the categories first, so this trigger
-- does nothing in production. It keeps the projection correct for any order.
CREATE TRIGGER scan_categories_ranked_after_insert AFTER INSERT ON scan_categories
BEGIN
  INSERT OR REPLACE INTO ranked_category_scores (website_id, category, percentage, industry,
    overall_score, completed_at, scan_id, domain)
  SELECT w.id, NEW.category,
    CASE WHEN NEW.max_score > 0 THEN NEW.score * 100.0 / NEW.max_score ELSE 0 END,
    w.category, w.latest_ranked_overall_score, w.latest_ranked_completed_at,
    w.latest_ranked_scan_id, w.domain
  FROM websites AS w
  WHERE w.latest_ranked_scan_id = NEW.scan_id AND w.latest_ranked_overall_score IS NOT NULL
    AND w.latest_ranked_inserted_at IS NOT NULL;
END;

-- ---------------------------------------------------------------------------
-- 3. Domain trigrams for the search
--
-- Each distinct three-character piece of each domain, and the number of
-- websites per piece. A search of three or more characters reads the
-- websites of its rarest piece and checks each domain with LIKE. Triggers
-- cannot use a WITH clause, so `trigram_positions` gives the positions 1 to
-- 251 (a domain has at most 253 characters).
-- ---------------------------------------------------------------------------

CREATE TABLE trigram_positions (position INTEGER PRIMARY KEY NOT NULL);

INSERT INTO trigram_positions (position)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 251)
SELECT i FROM n;

CREATE TABLE website_trigrams (
  trigram TEXT NOT NULL,
  website_id TEXT NOT NULL,
  PRIMARY KEY (trigram, website_id)
) WITHOUT ROWID;

CREATE TABLE trigram_counts (
  trigram TEXT PRIMARY KEY NOT NULL,
  websites INTEGER NOT NULL CHECK (websites >= 0)
) WITHOUT ROWID;

INSERT INTO website_trigrams (trigram, website_id)
SELECT DISTINCT substr(w.domain, p.position, 3), w.id
FROM websites AS w
JOIN trigram_positions AS p ON p.position <= length(w.domain) - 2;

INSERT INTO trigram_counts (trigram, websites)
SELECT trigram, count(*) FROM website_trigrams GROUP BY trigram;

CREATE TRIGGER websites_trigrams_after_insert AFTER INSERT ON websites
BEGIN
  INSERT INTO trigram_counts (trigram, websites)
  SELECT DISTINCT substr(NEW.domain, position, 3), 1
  FROM trigram_positions WHERE position <= length(NEW.domain) - 2
  ON CONFLICT (trigram) DO UPDATE SET websites = websites + 1;
  INSERT OR IGNORE INTO website_trigrams (trigram, website_id)
  SELECT DISTINCT substr(NEW.domain, position, 3), NEW.id
  FROM trigram_positions WHERE position <= length(NEW.domain) - 2;
END;

CREATE TRIGGER websites_trigrams_after_delete AFTER DELETE ON websites
BEGIN
  UPDATE trigram_counts SET websites = websites - 1
  WHERE trigram IN (
    SELECT substr(OLD.domain, position, 3)
    FROM trigram_positions WHERE position <= length(OLD.domain) - 2
  );
  DELETE FROM website_trigrams
  WHERE website_id = OLD.id AND trigram IN (
    SELECT substr(OLD.domain, position, 3)
    FROM trigram_positions WHERE position <= length(OLD.domain) - 2
  );
END;

CREATE TRIGGER websites_trigrams_after_update AFTER UPDATE OF domain ON websites
WHEN OLD.domain IS NOT NEW.domain
BEGIN
  UPDATE trigram_counts SET websites = websites - 1
  WHERE trigram IN (
    SELECT substr(OLD.domain, position, 3)
    FROM trigram_positions WHERE position <= length(OLD.domain) - 2
  );
  DELETE FROM website_trigrams
  WHERE website_id = OLD.id AND trigram IN (
    SELECT substr(OLD.domain, position, 3)
    FROM trigram_positions WHERE position <= length(OLD.domain) - 2
  );
  INSERT INTO trigram_counts (trigram, websites)
  SELECT DISTINCT substr(NEW.domain, position, 3), 1
  FROM trigram_positions WHERE position <= length(NEW.domain) - 2
  ON CONFLICT (trigram) DO UPDATE SET websites = websites + 1;
  INSERT OR IGNORE INTO website_trigrams (trigram, website_id)
  SELECT DISTINCT substr(NEW.domain, position, 3), NEW.id
  FROM trigram_positions WHERE position <= length(NEW.domain) - 2;
END;

-- ---------------------------------------------------------------------------
-- 4. Indexes for the sorts
--
-- `websites_rankings_score_desc_index` and `websites_rankings_newest_index`
-- (0001) serve the sorts `score_desc` and `newest` without a filter.
-- ---------------------------------------------------------------------------

CREATE INDEX websites_rankings_score_asc_index
  ON websites (latest_ranked_overall_score ASC, latest_ranked_completed_at DESC,
    latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_domain_index
  ON websites (domain) WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_industry_score_desc_index
  ON websites (category, latest_ranked_overall_score DESC, latest_ranked_completed_at DESC,
    latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_industry_score_asc_index
  ON websites (category, latest_ranked_overall_score ASC, latest_ranked_completed_at DESC,
    latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_industry_newest_index
  ON websites (category, latest_ranked_completed_at DESC, latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_industry_domain_index
  ON websites (category, domain) WHERE latest_ranked_scan_id IS NOT NULL;
