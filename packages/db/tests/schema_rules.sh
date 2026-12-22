#!/usr/bin/env bash
# Checks the rules that the schema enforces: the ranking projection, the
# immutable records, the unique active scan, the conditional writes and the
# unique index that replaces NULLS NOT DISTINCT, and the page scan tables.
#
# Usage:
#   packages/db/tests/schema_rules.sh sqlite <work-dir>   SQLite shell ($SQLITE3, default sqlite3)
#   packages/db/tests/schema_rules.sh d1 <work-dir>       local D1 through Miniflare
#
# Each case runs as one request. A request with several statements is atomic
# in both engines, like a D1 batch.
set -euo pipefail

mode="${1:?mode: sqlite or d1}"
work="${2:?work directory}"
here="$(cd "$(dirname "$0")" && pwd)"
# 0018 adds the page scan tables. It refers to no table of another migration.
migrations=("$here/../migrations/0001_initial.sql" "$here/../migrations/0002_triggers.sql"
  "$here/../migrations/0018_page_scans.sql")
sqlite="${SQLITE3:-sqlite3}"
mkdir -p "$work"
work="$(cd "$work" && pwd)"
failures=0

case "$mode" in
  sqlite)
    db="$work/rules.db"
    rm -f "$db"
    cat "${migrations[@]}" | "$sqlite" -bail "$db"
    # One request: the statements run in one transaction, as in a D1 batch.
    # D1 enforces foreign keys. The SQLite shell needs the pragma for each connection.
    # The statements go to standard input, each on its own line. With `-bail`,
    # the shell then stops at the failed line and never reaches COMMIT. The
    # macOS shell (/usr/bin/sqlite3) runs the rest of a line after an error,
    # so one line with BEGIN, the case and COMMIT commits a failed batch.
    run() {
      printf 'PRAGMA foreign_keys = ON;\nBEGIN;\n%s;\nCOMMIT;\n' "$1" | "$sqlite" -bail "$db" 2>&1 \
        && echo ok || true
    }
    query() { "$sqlite" "$db" "$1"; }
    # The cases depend on the rollback of a failed request. Check it first, so
    # that a shell with other error behaviour stops with a clear message.
    "$sqlite" "$db" "CREATE TABLE shell_probe (x INTEGER CHECK (x < 5)) STRICT"
    run "INSERT INTO shell_probe VALUES (1);
      INSERT INTO shell_probe VALUES (9)" > /dev/null
    if [ "$(query "SELECT count(*) FROM shell_probe")" != "0" ]; then
      echo "error: $sqlite ($("$sqlite" --version | cut -d' ' -f1)) commits a request after a failed statement." >&2
      echo "Use a shell that stops at the first error, for example SQLITE3=\$(brew --prefix sqlite)/bin/sqlite3." >&2
      exit 2
    fi
    "$sqlite" "$db" "DROP TABLE shell_probe"
    ;;
  d1)
    rm -rf "$work/d1-state"

    d1() { node "$here/../../../tooling/d1/local.ts" "$work/d1-state" "$@"; }
    for migration in "${migrations[@]}"; do d1 "$migration" > /dev/null 2>&1; done
    # Output that is not JSON is a D1 failure. It becomes an error text,
    # so that expect_ok cannot pass on it.
    run() {
      local out
      out="$(printf '%s' "$1" | d1 2>&1 || true)"
      printf '%s' "$out" | jq -r 'if type == "object" and .error then .error.text else "ok" end' 2>/dev/null \
        || echo "error: D1 output is not JSON"
    }
    query() { printf '%s' "$1" | d1 2>/dev/null | jq -r '.[-1].results[] | [.[]] | map(tostring) | join("|")'; }
    ;;
  *)
    echo "unknown mode: $mode" >&2
    exit 64
    ;;
esac

expect_ok() {
  local name="$1" out
  out="$(run "$2")"
  if [ -z "$out" ] || printf '%s' "$out" | grep -qiE 'error|abort|constraint|immutable'; then
    echo "FAIL $name: unexpected error: $out"
    failures=$((failures + 1))
  else
    echo "ok   $name"
  fi
}

expect_error() {
  local name="$1" pattern="$3" out
  out="$(run "$2")"
  if printf '%s' "$out" | grep -qiE "$pattern"; then
    echo "ok   $name"
  else
    echo "FAIL $name: expected /$pattern/, got: $out"
    failures=$((failures + 1))
  fi
}

expect_value() {
  local name="$1" expected="$3" actual
  actual="$(query "$2")"
  if [ "$actual" = "$expected" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: expected '$expected', got '$actual'"
    failures=$((failures + 1))
  fi
}

w1="00000001-0000-4000-8000-000000000001"
w2="00000001-0000-4000-8000-000000000002"
s1="00000002-0000-4000-8000-000000000001"
s2="00000002-0000-4000-8000-000000000002"
s3="00000002-0000-4000-8000-000000000003"
digest="CAST('01234567890123456789012345678901' AS BLOB)"

expect_ok "insert websites" "
  INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES
    ('$w1', 'https://a.example/', 'a.example', 1, 1),
    ('$w2', 'https://b.example/', 'b.example', 1, 1)"

# Ranking projection -----------------------------------------------------------

expect_ok "insert a completed scan" "
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at, completed_at,
    overall_score, ranking_overall_score, ranking_letter_grade, ranking_projection_version, document_sha256)
  VALUES ('$s1', '$w1', 'completed', 100, 200, 200, 50, 50, 'C', 2, $digest)"
expect_value "projection names the completed scan" \
  "SELECT latest_ranked_scan_id || ':' || latest_ranked_overall_score FROM websites WHERE id = '$w1'" \
  "$s1:50"

expect_ok "insert a pending scan" "
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at) VALUES ('$s2', '$w1', 'pending', 300, 300)"
expect_error "a second active scan for one website fails" "
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at) VALUES ('$s3', '$w1', 'running', 301, 301)" \
  "UNIQUE"

expect_error "a completed scan without a document fails" "
  UPDATE scans SET status = 'completed', completed_at = 400, ranking_overall_score = 80,
    ranking_letter_grade = 'A', ranking_projection_version = 2
  WHERE id = '$s2' AND status IN ('pending', 'running')" \
  "CHECK"

# The completion request: checkpoint rows and the status change in one batch.
# The inserts read the scan status, so a scan that left pending or running
# gets no rows, and the UPDATE changes no row.
completion="
  INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
    SELECT '$s2', 'discovery', 10, 30, 30
    WHERE EXISTS (SELECT 1 FROM scans WHERE id = '$s2' AND status IN ('pending', 'running'));
  INSERT INTO scan_checkpoints (scan_id, checkpoint_id, category, status, score, max_score)
    SELECT '$s2', j.value ->> 'id', 'discovery', j.value ->> 'status', j.value ->> 'score', j.value ->> 'max'
    FROM json_each('[{\"id\":\"1.1\",\"status\":\"pass\",\"score\":2,\"max\":2},{\"id\":\"1.2\",\"status\":\"fail\",\"score\":0,\"max\":3}]') AS j
    WHERE EXISTS (SELECT 1 FROM scans WHERE id = '$s2' AND status IN ('pending', 'running'));
  UPDATE scans SET status = 'completed', completed_at = 400, updated_at = 400, ranking_overall_score = 80,
    ranking_letter_grade = 'A', ranking_projection_version = 2, document_sha256 = $digest
  WHERE id = '$s2' AND status IN ('pending', 'running')"
expect_ok "complete a running scan in one batch" "$completion"
expect_value "the batch wrote two checkpoint rows from one JSON parameter" \
  "SELECT count(*) FROM scan_checkpoints WHERE scan_id = '$s2'" "2"
expect_value "projection moves to the newer scan" \
  "SELECT latest_ranked_scan_id || ':' || latest_ranked_overall_score FROM websites WHERE id = '$w1'" \
  "$s2:80"
expect_ok "a second completion batch is a no-op" "$completion"
expect_value "the no-op wrote no rows" "SELECT count(*) FROM scan_checkpoints WHERE scan_id = '$s2'" "2"

expect_error "the scan document hash is immutable" \
  "UPDATE scans SET document_sha256 = CAST('abcdefghijabcdefghijabcdefghijab' AS BLOB) WHERE id = '$s2'" \
  "immutable"
expect_error "checkpoint rows are immutable" \
  "UPDATE scan_checkpoints SET status = 'pass' WHERE scan_id = '$s2' AND checkpoint_id = '1.2'" \
  "immutable"

expect_ok "fail the newer scan" "UPDATE scans SET status = 'failed' WHERE id = '$s2'"
expect_value "projection returns to the older scan" \
  "SELECT latest_ranked_scan_id FROM websites WHERE id = '$w1'" "$s1"

expect_ok "move the older scan to another website" "UPDATE scans SET website_id = '$w2' WHERE id = '$s1'"
expect_value "projection of the old website is empty" \
  "SELECT ifnull(latest_ranked_scan_id, 'none') FROM websites WHERE id = '$w1'" "none"
expect_value "projection of the new website names the scan" \
  "SELECT latest_ranked_scan_id FROM websites WHERE id = '$w2'" "$s1"

expect_ok "delete the ranked scan" "DELETE FROM scans WHERE id = '$s1'"
expect_value "projection is empty after the delete" \
  "SELECT ifnull(latest_ranked_scan_id, 'none') FROM websites WHERE id = '$w2'" "none"

# Conditional write: a status change that lost the race changes no row --------

expect_ok "insert a scan for the race" "
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at) VALUES ('$s3', '$w2', 'running', 500, 500)"
expect_ok "cancel the scan" "UPDATE scans SET status = 'canceled' WHERE id = '$s3' AND status IN ('pending', 'running')"
expect_value "a late completion changes no row" \
  "UPDATE scans SET status = 'failed' WHERE id = '$s3' AND status IN ('pending', 'running') RETURNING id; SELECT changes()" \
  "0"

# Batch assertion: a compare-and-set that lost the race rolls back the batch ------

expect_error "a failed assertion rolls back the batch" "
  INSERT INTO site_audit_events (id, inserted_at) VALUES ('assertion-probe', 1);
  UPDATE scans SET updated_at = 600 WHERE id = '$s3' AND status = 'running';
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1" \
  "batch_assertion_failed"
expect_value "the insert before the failed assertion is gone" \
  "SELECT count(*) FROM site_audit_events WHERE id = 'assertion-probe'" "0"
expect_ok "a passed assertion keeps the batch" "
  UPDATE scans SET updated_at = 600 WHERE id = '$s3' AND status = 'canceled';
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
  INSERT INTO site_audit_events (id, inserted_at) VALUES ('assertion-probe', 1)"
expect_value "the insert after the passed assertion stays" \
  "SELECT count(*) FROM site_audit_events WHERE id = 'assertion-probe'" "1"

# Monitoring events -------------------------------------------------------------

m1="00000008-0000-4000-8000-000000000001"
expect_ok "insert a monitored site and an event" "
  INSERT INTO monitored_sites (id, website_id, status, management_token_digest, inserted_at, updated_at)
    VALUES ('$m1', '$w1', 'verified', $digest, 1, 1);
  INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
    VALUES ('00000010-0000-4000-8000-000000000001', '$m1', 'ownership_verified', 'k1', '{}', 1, 1)"
expect_error "a monitoring event cannot change" \
  "UPDATE monitoring_events SET event_key = 'k2'" "immutable"
expect_error "a direct delete of a monitoring event fails" \
  "DELETE FROM monitoring_events" "immutable"
expect_ok "a site delete removes its events through the cascade" "DELETE FROM monitored_sites WHERE id = '$m1'"
expect_value "no events remain" "SELECT count(*) FROM monitoring_events" "0"

# Benchmark publication ------------------------------------------------------------

c1="00000012-0000-4000-8000-000000000001"
r1="00000014-0000-4000-8000-000000000001"
expect_ok "insert a cohort and a collecting report" "
  INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff, cohort_seed,
    selection_algorithm_version, definition, frame_counts, limitations, total_entries, inserted_at, updated_at)
    VALUES ('$c1', 'v1', '1', 1, 'seed', '1', '{}', '{}', '[]', 0, 1, 1);
  INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile, analysis_version,
    intended_rescan_at, status, inserted_at, updated_at)
    VALUES ('$r1', '$c1', 'v1', '2026-10-30', 'p', '1', 1, 'collecting', 1, 1)"
expect_error "rates need a ready report" "
  INSERT INTO benchmark_checkpoint_rates VALUES ('$r1', '1.1', 1, 1, 0, 0, 0)" "ready report"
expect_ok "the publish batch writes rates and publishes" "
  UPDATE benchmark_reports SET status = 'ready', aggregate_snapshot = '{}' WHERE id = '$r1';
  INSERT INTO benchmark_checkpoint_rates VALUES ('$r1', '1.1', 2, 1, 0, 1, 0);
  UPDATE benchmark_reports SET status = 'published', published_at = 2 WHERE id = '$r1'"
expect_error "rates of a published report are immutable" \
  "DELETE FROM benchmark_checkpoint_rates WHERE report_id = '$r1'" "immutable"
expect_error "a published report is immutable" \
  "UPDATE benchmark_reports SET profile = 'x' WHERE id = '$r1'" "immutable"
expect_ok "lock the cohort" "UPDATE benchmark_cohorts SET locked_at = 3 WHERE id = '$c1'"
expect_error "a locked cohort is immutable" \
  "UPDATE benchmark_cohorts SET cohort_seed = 'x' WHERE id = '$c1'" "immutable"

# NULLS NOT DISTINCT replacement ----------------------------------------------------

m2="00000008-0000-4000-8000-000000000002"
b1="00000016-0000-4000-8000-000000000001"
expect_ok "insert an import batch" "
  INSERT INTO monitored_sites (id, website_id, status, management_token_digest, inserted_at, updated_at)
    VALUES ('$m2', '$w2', 'verified', CAST('11111111111111111111111111111111' AS BLOB), 1, 1);
  INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type, schema_version,
    content_sha256, status, source_date_from, source_date_to, source_timezone, source_scope,
    accepted_rows, rejected_rows, unverified_rows, retention_expires_at, inserted_at, updated_at)
    VALUES ('$b1', '$m2', 'r1', 'search_console', '1', $digest, 'failed', '2026-11-01', '2026-11-30',
      'UTC', '{}', 0, 0, 0, 9, 1, 1);
  INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind, value_integer,
    inserted_at, updated_at)
    VALUES ('00000017-0000-4000-8000-000000000001', '$b1', '2026-11-01', 'search_clicks', 'reported', 4, 1, 1)"
expect_error "a duplicate metric with NULL dimensions fails" "
  INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind, value_integer,
    inserted_at, updated_at)
    VALUES ('00000017-0000-4000-8000-000000000002', '$b1', '2026-11-01', 'search_clicks', 'reported', 5, 1, 1)" \
  "UNIQUE"
expect_error "a date column rejects a timestamp" "
  INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind, value_integer,
    inserted_at, updated_at)
    VALUES ('00000017-0000-4000-8000-000000000003', '$b1', '2026-11-02T00:00:00Z', 'search_clicks',
      'reported', 4, 1, 1)" "CHECK"


# Monitoring schedule: the run uses the active scan, new or not ------------------
# The alarm planned a new scan, but a user scan became active first. The scan
# INSERT does nothing, the run takes the active scan, and the slot is not lost.

w3="00000001-0000-4000-8000-000000000003"
m3="00000008-0000-4000-8000-000000000003"
p3="00000009-0000-4000-8000-000000000003"
expect_ok "insert a monitored site with a policy and a user scan" "
  INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES ('$w3', 'https://c.example/', 'c.example', 1, 1);
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at, completed_at, overall_score,
    ranking_overall_score, ranking_letter_grade, ranking_projection_version, document_sha256)
    VALUES ('00000002-0000-4000-8000-000000000031', '$w3', 'completed', 10, 10, 10, 60, 60, 'C', 2, $digest);
  INSERT INTO monitored_sites (id, website_id, status, management_token_digest, current_policy_version,
    next_run_at, schedule, inserted_at, updated_at)
    VALUES ('$m3', '$w3', 'verified', CAST('33333333333333333333333333333333' AS BLOB), 1, 1000, 'daily', 1, 1);
  INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id, schema_version,
    methodology_version, profile, baseline_scan_id, required_checks, inserted_at, updated_at)
    VALUES ('$p3', '$m3', 1, 'req-3', '1', '2026-10-30', 'p', '00000002-0000-4000-8000-000000000031', '[]', 1, 1);
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
    VALUES ('00000002-0000-4000-8000-000000000032', '$w3', 'running', 20, 20)"
schedule="
  INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
    SELECT '00000002-0000-4000-8000-000000000033', '$w3', 'pending', 30, 30
    WHERE NOT EXISTS (SELECT 1 FROM scans WHERE website_id = '$w3' AND status IN ('pending', 'running'));
  INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id, scheduled_for,
    status, inserted_at, updated_at)
    SELECT '0000000b-0000-4000-8000-000000000031', '$m3', s.id, '$p3',
      '00000002-0000-4000-8000-000000000031', 1000, 'awaiting_scan', 30, 30
    FROM scans AS s WHERE s.website_id = '$w3' AND s.status IN ('pending', 'running');
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
  UPDATE monitored_sites SET next_run_at = 2000, updated_at = 30 WHERE id = '$m3' AND next_run_at = 1000;
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1"
expect_ok "the schedule batch reuses the active user scan" "$schedule"
expect_value "the run points at the user scan" \
  "SELECT scan_id FROM monitoring_runs WHERE monitored_site_id = '$m3'" "00000002-0000-4000-8000-000000000032"
expect_error "a second alarm for the same slot fails the assertion" "$schedule" "batch_assertion_failed|UNIQUE"

# Pending setup: two requests for one website, email and purpose reuse one setup

ps="
  INSERT INTO monitoring_pending_setups (id, website_id, email, email_digest, locale, purpose, state,
    expires_at, inserted_at, updated_at)
    SELECT :new_setup, '$w3', 'owner@mail.example', CAST('44444444444444444444444444444444' AS BLOB), 'en',
      'setup', 'awaiting_email', 9999999999999, 40, 40
    WHERE NOT EXISTS (
      SELECT 1 FROM monitoring_pending_setups
      WHERE website_id = '$w3' AND email_digest = CAST('44444444444444444444444444444444' AS BLOB)
        AND purpose = 'setup' AND cancelled_at IS NULL AND consumed_at IS NULL AND expires_at > 50);
  UPDATE monitoring_access_requests SET revoked_at = 50
    WHERE pending_setup_id = (
      SELECT id FROM monitoring_pending_setups
      WHERE website_id = '$w3' AND email_digest = CAST('44444444444444444444444444444444' AS BLOB)
        AND purpose = 'setup' AND cancelled_at IS NULL AND consumed_at IS NULL AND expires_at > 50
      ORDER BY inserted_at DESC LIMIT 1)
      AND consumed_at IS NULL AND revoked_at IS NULL;
  INSERT INTO monitoring_access_requests (id, pending_setup_id, purpose, email, email_digest, token_digest,
    expires_at, inserted_at, updated_at)
    SELECT :new_request, id, 'setup', 'owner@mail.example', email_digest, :token, 9999999999999, 50, 50
    FROM monitoring_pending_setups
    WHERE website_id = '$w3' AND email_digest = CAST('44444444444444444444444444444444' AS BLOB)
      AND purpose = 'setup' AND cancelled_at IS NULL AND consumed_at IS NULL AND expires_at > 50
    ORDER BY inserted_at DESC LIMIT 1"
# Bind the values through variables: bash removes quotes inside the
# replacement text of ${var//pattern/text}.
bind_setup() {
  local sql="$ps" setup="'$1'" request="'$2'" token="CAST('$3' AS BLOB)"
  sql="${sql//:new_setup/$setup}"
  sql="${sql//:new_request/$request}"
  printf '%s' "${sql//:token/$token}"
}
first="$(bind_setup 00000018-0000-4000-8000-000000000001 00000019-0000-4000-8000-000000000001 55555555555555555555555555555551)"
second="$(bind_setup 00000018-0000-4000-8000-000000000002 00000019-0000-4000-8000-000000000002 55555555555555555555555555555552)"
expect_ok "the first setup request" "$first"
expect_ok "the second setup request" "$second"
expect_value "one pending setup and one open request remain" \
  "SELECT (SELECT count(*) FROM monitoring_pending_setups WHERE website_id = '$w3') || ':' ||
    (SELECT count(*) FROM monitoring_access_requests WHERE revoked_at IS NULL)" "1:1"

# Payment after a refund: the order becomes refunded and gets no run -------------

expect_ok "insert a pending order and a refund marker" "
  INSERT INTO site_audit_orders (id, url, owner_hash, plan, amount_cents, currency, max_pages, status,
    checkout_id, inserted_at, updated_at)
    VALUES ('0000001a-0000-4000-8000-000000000001', 'https://c.example/', 'h', 'basic', 4900, 'eur', 50,
      'pending', 'cs_1', 1, 1);
  INSERT INTO site_audit_events (id, inserted_at) VALUES ('refunded-payment:pi_1', 1)"
expect_ok "the paid event after the refund" "
  INSERT INTO site_audit_events (id, inserted_at) VALUES ('evt_paid_1', 2);
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
  UPDATE site_audit_orders
    SET status = CASE WHEN EXISTS (SELECT 1 FROM site_audit_events WHERE id = 'refunded-payment:pi_1')
      THEN 'refunded' ELSE 'paid' END,
      paid_at = 2, payment_intent_id = 'pi_1', updated_at = 2
    WHERE checkout_id = 'cs_1' AND status = 'pending';
  INSERT INTO site_audit_runs (id, order_id, sequence, inserted_at, updated_at)
    SELECT '0000001b-0000-4000-8000-000000000001', id, 1, 2, 2 FROM site_audit_orders
    WHERE checkout_id = 'cs_1' AND status = 'paid' AND changes() = 1"
expect_value "the order is refunded with the payment intent and has no run" \
  "SELECT status || ':' || payment_intent_id || ':' || (SELECT count(*) FROM site_audit_runs) FROM site_audit_orders" \
  "refunded:pi_1:0"
expect_error "the same paid event again fails the assertion" "
  INSERT INTO site_audit_events (id, inserted_at) VALUES ('evt_paid_1', 3) ON CONFLICT DO NOTHING;
  UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1" "batch_assertion_failed"

# Page scans: a separate stream that never touches `scans` or `websites` ------------

t1="0000001c-0000-4000-8000-000000000001"
ps1="0000001d-0000-4000-8000-000000000001"
ps2="0000001d-0000-4000-8000-000000000002"
site_rows="SELECT (SELECT count(*) FROM scans) || ':' || (SELECT count(*) FROM websites) || ':' ||
  (SELECT group_concat(id || '=' || ifnull(latest_ranked_scan_id, 'none') || '@' || updated_at, ',') FROM websites)"
sites_before="$(query "$site_rows")"
expect_ok "insert a page target" "
  INSERT INTO page_targets (id, domain, origin, path, inserted_at)
    VALUES ('$t1', 'a.example', 'https://a.example', '/docs/', 1)"
expect_error "a second target for one origin and path fails" "
  INSERT INTO page_targets (id, domain, origin, path, inserted_at)
    VALUES ('0000001c-0000-4000-8000-000000000002', 'a.example', 'https://a.example', '/docs/', 1)" "UNIQUE"
expect_ok "the same path on the http origin is another target" "
  INSERT INTO page_targets (id, domain, origin, path, inserted_at)
    VALUES ('0000001c-0000-4000-8000-000000000002', 'a.example', 'http://a.example', '/docs/', 1)"
expect_error "an origin of another domain fails" "
  INSERT INTO page_targets (id, domain, origin, path, inserted_at)
    VALUES ('0000001c-0000-4000-8000-000000000003', 'a.example', 'https://b.example', '/docs/', 1)" "CHECK"
expect_error "a path without a leading slash fails" "
  INSERT INTO page_targets (id, domain, origin, path, inserted_at)
    VALUES ('0000001c-0000-4000-8000-000000000003', 'a.example', 'https://a.example', 'docs/', 1)" "CHECK"
expect_ok "insert a pending page scan" "
  INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
    VALUES ('$ps1', '$t1', 'pending', '2027-01', 10, 10)"
expect_error "a second active page scan for one target fails" "
  INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
    VALUES ('$ps2', '$t1', 'running', '2027-01', 11, 11)" "UNIQUE"
expect_error "a completed page scan without a document fails" "
  UPDATE page_scans SET status = 'completed', outcome = 'scored', page_score = 60
  WHERE id = '$ps1' AND status IN ('pending', 'running')" "CHECK"
expect_error "a page score without the scored outcome fails" "
  UPDATE page_scans SET outcome = 'incomplete', page_score = 60 WHERE id = '$ps1'" "CHECK"
expect_error "a page score without an outcome fails" "
  UPDATE page_scans SET outcome = NULL, page_score = 60 WHERE id = '$ps1'" "CHECK"
expect_error "a scored outcome without a page score fails" "
  UPDATE page_scans SET outcome = 'scored', page_score = NULL WHERE id = '$ps1'" "CHECK"

# The completion request: the target time and the status change in one batch.
# Both statements read the page scan status, so a second batch changes no row.
page_completion="
  UPDATE page_targets SET last_scanned_at = max(coalesce(last_scanned_at, 0), 20)
    WHERE id = (SELECT target_id FROM page_scans WHERE id = '$ps1' AND status IN ('pending', 'running'));
  UPDATE page_scans SET status = 'completed', completed_at = 20, updated_at = 20, outcome = 'scored',
    page_score = 60, document_sha256 = $digest
  WHERE id = '$ps1' AND status IN ('pending', 'running')"
expect_ok "complete a page scan in one batch" "$page_completion"
expect_value "the batch set the time of the target" \
  "SELECT last_scanned_at FROM page_targets WHERE id = '$t1'" "20"
expect_ok "insert a newer page scan" "
  INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
    VALUES ('$ps2', '$t1', 'canceled', '2027-01', 30, 30);
  UPDATE page_targets SET last_scanned_at = 30 WHERE id = '$t1'"
expect_ok "a second page completion batch is a no-op" "$page_completion"
expect_value "the no-op kept the target time and the scan" \
  "SELECT (SELECT last_scanned_at FROM page_targets WHERE id = '$t1') || ':' ||
    (SELECT status || ':' || completed_at FROM page_scans WHERE id = '$ps1')" "30:completed:20"
expect_error "the page scan document hash is immutable" \
  "UPDATE page_scans SET document_sha256 = CAST('abcdefghijabcdefghijabcdefghijab' AS BLOB) WHERE id = '$ps1'" \
  "immutable"
expect_value "page scans changed no site scan, no website and no ranking projection" \
  "$site_rows" "$sites_before"
expect_ok "a target delete removes its page scans through the cascade" \
  "DELETE FROM page_targets WHERE id = '$t1'"
expect_value "no page scans remain" "SELECT count(*) FROM page_scans" "0"

if [ "$failures" -gt 0 ]; then
  echo "$failures case(s) failed"
  exit 1
fi
echo "all cases passed ($mode)"
