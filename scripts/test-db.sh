#!/usr/bin/env bash
# Applies the migrations to a throwaway local Postgres with stubbed auth/realtime
# schemas and runs supabase/tests/referee_test.sql. Needs Postgres 15+ binaries.
set -euo pipefail
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}
DIR=$(mktemp -d)
PORT=${PORT:-54329}
"$BIN/initdb" -D "$DIR" -U postgres >/dev/null
"$BIN/pg_ctl" -D "$DIR" -o "-p $PORT -k $DIR" -l "$DIR/log" start >/dev/null
trap '"$BIN/pg_ctl" -D "$DIR" stop >/dev/null; rm -rf "$DIR"' EXIT
PSQL=("$BIN/psql" -h "$DIR" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -f supabase/tests/local_stubs.sql
for f in supabase/migrations/*.sql; do
  case "$f" in *scheduled_jobs*) continue ;; esac
  # pg_net is stubbed in local_stubs.sql.
  grep -v "create extension if not exists pg_net" "$f" | "${PSQL[@]}"
done
"${PSQL[@]}" -o /dev/null -f supabase/tests/referee_test.sql
echo "database tests passed"
