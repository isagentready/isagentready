#!/usr/bin/env bash
# Loads the D1 schema and the synthetic data, then runs each named query in
# packages/db/queries with EXPLAIN QUERY PLAN and a timing.
#
# Usage:
#   packages/db/queries/prove.sh sqlite <work-dir>    SQLite shell ($SQLITE3, default sqlite3)
#   packages/db/queries/prove.sh d1 <work-dir>        local D1 through Miniflare
#
# The work directory receives the database, and the
# report (`report-sqlite.md` or `report-d1.md`). The script writes nothing in
# the repository.
set -euo pipefail

# The literal binding uses pattern substitution with quotes, which needs bash 5.
# patsub_replacement (bash 5.2) would replace `&` in a value with the match.
if [ "${BASH_VERSINFO[0]}" -lt 5 ]; then
  echo "prove.sh needs bash 5 or later" >&2
  exit 64
fi
shopt -u patsub_replacement 2>/dev/null || true

mode="${1:?mode: sqlite or d1}"
work="${2:?work directory}"
runs="${RUNS:-200}"
here="$(cd "$(dirname "$0")" && pwd)"
migrations=("$here/../migrations/0001_initial.sql" "$here/../migrations/0002_triggers.sql")
sqlite="${SQLITE3:-sqlite3}"
mkdir -p "$work"
work="$(cd "$work" && pwd)"
db="$work/proof.db"
report="$work/report-$mode.md"

# The parameter values come from the synthetic data. The domain is the website
# with the most completed scans. The scan is its latest scan.
param_sql="
WITH busy AS (SELECT w.domain FROM websites w JOIN scans s ON s.website_id = w.id
  WHERE s.status = 'completed' AND w.latest_ranked_scan_id IS NOT NULL
  GROUP BY w.id ORDER BY count(*) DESC, w.domain LIMIT 1)
SELECT 'domain', (SELECT domain FROM busy)
UNION ALL SELECT 'scan_id', (SELECT s.id FROM scans s JOIN websites w ON w.id = s.website_id
  WHERE w.domain = (SELECT domain FROM busy) ORDER BY s.inserted_at DESC LIMIT 1)
UNION ALL SELECT 'domain_a', (SELECT domain FROM busy)
UNION ALL SELECT 'domain_b', 'site43.example'
UNION ALL SELECT 'per_page', '25'
UNION ALL SELECT 'offset', '25'
UNION ALL SELECT 'limit', '20'
UNION ALL SELECT 'search_pattern', '%1%'
UNION ALL SELECT 'industry', 'Tech'
UNION ALL SELECT 'min_score', '40'
UNION ALL SELECT 'max_score', '69'
UNION ALL SELECT 'category', 'agent_protocols'
UNION ALL SELECT 'scan_ids', (SELECT json_group_array(id) FROM (SELECT latest_ranked_scan_id id FROM websites
  WHERE latest_ranked_scan_id IS NOT NULL ORDER BY latest_ranked_overall_score DESC,
  latest_ranked_completed_at DESC, latest_ranked_scan_id DESC, domain LIMIT 25))
UNION ALL SELECT 'checkpoint_id', '1.3'
UNION ALL SELECT 'report_id', (SELECT id FROM benchmark_reports LIMIT 1)
UNION ALL SELECT 'site_id', (SELECT id FROM monitored_sites ORDER BY id LIMIT 1)
UNION ALL SELECT 'runs_limit', '25'
UNION ALL SELECT 'events_limit', '25'
UNION ALL SELECT 'alerts_limit', '50'
UNION ALL SELECT 'run_ids', (SELECT json_group_array(id) FROM monitoring_runs)
UNION ALL SELECT 'event_keys', (SELECT json_group_array(event_key) FROM monitoring_events)
UNION ALL SELECT 'alert_ids', (SELECT json_group_array(id) FROM monitoring_alerts)
UNION ALL SELECT 'site_ids', (SELECT json_group_array(id) FROM monitored_sites);
"

# Prints each named statement of a query file as: name<TAB>sql on one line.
split_statements() {
  awk '
    function emit() { sub(/[ ;]+$/, "", sql); print name "\t" sql }
    /^-- name: / { if (name != "") emit(); name = $3; sql = ""; next }
    /^--/ { next }
    name != "" { sql = sql " " $0 }
    END { if (name != "") emit() }
  ' "$1"
}

# Replaces each :name with a quoted literal from params.tsv. Longest names first.
bind_literals() {
  local sql="$1"
  while IFS=$'\t' read -r key value; do
    if [[ "$value" =~ ^[0-9]+$ ]]; then
      sql="${sql//:$key/$value}"
    else
      # A variable keeps the quotes: bash removes quotes inside the replacement text.
      literal="'$value'"
      sql="${sql//:$key/$literal}"
    fi
  done < <(awk -F'\t' '{ print length($1) "\t" $0 }' "$work/params.tsv" | sort -rn | cut -f2-)
  printf '%s' "$sql"
}

median_line() {
  sort -n | awk '{ a[NR] = $1 } END { printf "median %.3f ms, min %.3f ms, max %.3f ms, runs %d", a[int((NR + 1) / 2)], a[1], a[NR], NR }'
}

now_ms() {
  perl -MTime::HiRes=time -e 'printf "%.3f", time * 1000'
}

# Mean time of one execution: the wall time of $runs executions in one shell
# process, minus the wall time of the same process with a trivial statement.
sqlite_mean_ms() {
  local sql="$1" t0 t1 t2 t3
  t0=$(now_ms)
  for _ in $(seq "$runs"); do echo "SELECT 1;"; done | "$sqlite" "$db" > /dev/null
  t1=$(now_ms)
  t2=$(now_ms)
  for _ in $(seq "$runs"); do echo "$sql;"; done | "$sqlite" "$db" > /dev/null
  t3=$(now_ms)
  awk -v a="$t0" -v b="$t1" -v c="$t2" -v d="$t3" -v n="$runs" \
    'BEGIN { m = ((d - c) - (b - a)) / n; if (m < 0) m = 0; printf "mean %.3f ms over %d runs", m, n }'
}

load_sqlite() {
  rm -f "$db"
  cat "${migrations[@]}" | "$sqlite" -bail "$db"
  local start end
  start=$(date +%s)
  # D1 enforces foreign keys. The SQLite shell needs the pragma.
  "$sqlite" -bail -cmd 'PRAGMA foreign_keys = ON' "$db" < "$here/fill.sql"
  end=$(date +%s)
  echo "fill: $((end - start)) s" >> "$report"
}

d1() {
  node "$here/../../../tooling/d1/local.ts" "$work/d1-state" "$@"
}

load_d1() {
  rm -rf "$work/d1-state"

  for migration in "${migrations[@]}"; do d1 "$migration" >> "$work/d1-schema.log" 2>&1; done
  local start end
  start=$(date +%s)
  d1 "$here/fill.sql" > "$work/d1-fill.log" 2>&1
  end=$(date +%s)
  echo "fill: $((end - start)) s" >> "$report"
}

d1_json() {
  printf '%s' "$1" | d1 2> "$work/d1-last.err"
}

: > "$report"
echo "# Query proof ($mode)" >> "$report"
echo >> "$report"

case "$mode" in
  sqlite)
    echo "engine: $("$sqlite" :memory: 'select sqlite_version()')" >> "$report"
    load_sqlite
    "$sqlite" -separator $'\t' "$db" "$param_sql" > "$work/params.tsv"
    echo "rows: $("$sqlite" "$db" "select (select count(*) from websites) || ' websites, ' || (select count(*) from scans) || ' scans, ' || (select count(*) from scan_checkpoints) || ' checkpoint rows'")" >> "$report"
    echo "file size: $(( $(stat -f %z "$db" 2>/dev/null || stat -c %s "$db") / 1048576 )) MiB" >> "$report"
    ;;
  d1)
    load_d1
    # The local D1 file is a normal SQLite file. The parameter values come from it.
    d1_file="$(find "$work/d1-state" -name '*.sqlite' -size +1M | head -1)"
    "$sqlite" -separator $'\t' "$d1_file" "$param_sql" > "$work/params.tsv"
    echo "rows: $("$sqlite" "$d1_file" "select (select count(*) from websites) || ' websites, ' || (select count(*) from scans) || ' scans, ' || (select count(*) from scan_checkpoints) || ' checkpoint rows'")" >> "$report"
    ;;
  *)
    echo "unknown mode: $mode" >&2
    exit 64
    ;;
esac

for file in "$here"/[0-9][0-9]_*.sql; do
  echo >> "$report"
  echo "## $(basename "$file")" >> "$report"
  while IFS=$'\t' read -r name sql; do
    bound="$(bind_literals "$sql")"
    echo >> "$report"
    echo "### $name" >> "$report"
    echo >> "$report"
    echo '```' >> "$report"
    case "$mode" in
      sqlite)
        "$sqlite" "$db" "EXPLAIN QUERY PLAN $bound" >> "$report"
        echo '```' >> "$report"
        rows="$("$sqlite" "$db" "SELECT count(*) FROM ($bound)")"
        timing="$(sqlite_mean_ms "$bound")"
        ;;
      d1)
        d1_json "EXPLAIN QUERY PLAN $bound" \
          | jq -r '.[0].results[] | "\(.id) \(.parent) \(.detail)"' >> "$report" || echo "plan failed: $(cat "$work/d1-last.err")" >> "$report"
        echo '```' >> "$report"
        rows="$(d1_json "SELECT count(*) AS n FROM ($bound)" | jq -r '.[0].results[0].n')"
        d1_runs="${D1_RUNS:-21}"
        repeated="$(for _ in $(seq "$d1_runs"); do printf 'SELECT * FROM (%s);' "$bound"; done)"
        durations="$(d1_json "$repeated" | jq -r '.[].meta.duration')"
        if [ "$(printf '%s\n' "$durations" | wc -l | tr -d ' ')" -eq 1 ]; then
          durations="$(for _ in $(seq "${D1_SINGLE_RUNS:-7}"); do
            d1_json "$bound" | jq -r '.[0].meta.duration'
          done)"
          timing="$(printf '%s\n' "$durations" | median_line) (separate invocations)"
        else
          timing="$(printf '%s\n' "$durations" | median_line)"
        fi
        ;;
    esac
    echo >> "$report"
    echo "rows: $rows. time: $timing" >> "$report"
  done < <(split_statements "$file")
done

echo "report: $report"
