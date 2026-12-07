#!/usr/bin/env bash
# Rehearses the D1 load step of the conversion on synthetic data at production
# row counts. It measures the load time and runs conversion/verify.sql.
#
# Steps:
#   1. Build the source rows in a SQLite file (migrations and queries/fill.sql).
#   2. Write the rows as SQL and join them into multi-row INSERT statements of
#      at most 90 000 bytes (the D1 limit for one statement is 100 KB).
#   3. Apply 0001_initial.sql to an empty local D1, load the rows, then apply
#      0002_triggers.sql.
#   4. Apply the remaining migrations and run conversion/verify.sql.
#
# Usage: packages/db/conversion/rehearse_load.sh <work-dir>
# Environment: SQLITE3 (default sqlite3).
set -euo pipefail

work="${1:?work directory}"
here="$(cd "$(dirname "$0")" && pwd)"
migrations="$here/../migrations"
sqlite="${SQLITE3:-sqlite3}"
mkdir -p "$work"
work="$(cd "$work" && pwd)"

now_s() { perl -MTime::HiRes=time -e 'printf "%.1f", time'; }

rm -f "$work/source.db"
cat "$migrations/0001_initial.sql" "$migrations/0002_triggers.sql" | "$sqlite" -bail "$work/source.db"
{ echo 'PRAGMA foreign_keys = ON;'; cat "$here/../queries/fill.sql"; } | "$sqlite" -bail "$work/source.db"

# The dump lists the tables in creation order, so parents come before children.
# 0001_initial.sql seeds `batch_assertions`, so the dump leaves that row out.
"$sqlite" "$work/source.db" ".dump --data-only --nosys" \
  | grep -v -e '^BEGIN TRANSACTION;' -e '^COMMIT;' -e '^ANALYZE' -e 'sqlite_stat' -e 'INTO batch_assertions' \
  | awk -v max=90000 '
      function flush() { if (n > 0) print "INSERT INTO " table " VALUES" rows ";"; n = 0; rows = ""; size = 0 }
      /^INSERT INTO [^ ]+ VALUES\(.*\);$/ {
        t = $3; sub(/ VALUES\(.*/, "", t)
        v = $0; sub(/^INSERT INTO [^ ]+ VALUES/, "", v); sub(/;$/, "", v)
        if (t != table || size + length(v) > max) { flush(); table = t }
        rows = rows (n > 0 ? "," : "") v; n++; size += length(v) + 1
        next
      }
      { flush(); table = ""; print }
      END { flush() }
    ' > "$work/load.sql"

d1() { node "$here/../../../tooling/d1/local.ts" "$work/state" "$@"; }
rm -rf "$work/state"

d1 "$migrations/0001_initial.sql" > "$work/0001.log" 2>&1
t0=$(now_s)
d1 "$work/load.sql" > "$work/load.log" 2>&1
t1=$(now_s)
d1 "$migrations/0002_triggers.sql" > "$work/0002.log" 2>&1
t2=$(now_s)

echo "load file: $(( $(wc -c < "$work/load.sql") / 1048576 )) MiB, $(grep -c '^INSERT' "$work/load.sql") statements"
echo "load: $(awk -v a="$t0" -v b="$t1" 'BEGIN { print b - a }') s, triggers: $(awk -v a="$t1" -v b="$t2" 'BEGIN { print b - a }') s"

# The checks read the public projections from the current schema.
for migration in "$migrations"/*.sql; do
  name="$(basename "$migration")"
  case "$name" in 0001_*|0002_*) continue ;; esac
  d1 "$migration" > "$work/$name.log" 2>&1 || { tail -20 "$work/$name.log"; exit 1; }
done

# Run every named check of verify.sql except the ranking export.
awk '/^-- name: ranking_order/ { exit } { print }' "$here/verify.sql" > "$work/checks.sql"
d1 "$work/checks.sql" \
  | jq -r '.[] | .results[]? | "\(.check_name): \(.problems)"' | tee "$work/checks.txt"
expected="$(grep -c '^-- name: ' "$work/checks.sql")"
if [ "$(grep -c ': 0$' "$work/checks.txt")" -ne "$expected" ] || grep -qv ': 0$' "$work/checks.txt"; then
  echo "a check found problems, or a check returned no result (expected $expected results)"
  exit 1
fi
echo "all checks passed"
