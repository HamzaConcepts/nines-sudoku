-- Minimal stand-ins for Supabase's auth and realtime schemas, so the migrations
-- can be tested on a plain Postgres (see scripts/test-db.sh). Not used in Supabase.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema realtime;
create table realtime.messages (id bigserial primary key, topic text, extension text, event text, payload jsonb, private boolean, inserted_at timestamptz default now());
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql as $$
  insert into realtime.messages (topic, extension, event, payload, private) values (topic, 'broadcast', event, payload, private) $$;
alter table realtime.messages enable row level security;
grant usage on schema public, auth, realtime to anon, authenticated;
grant select, insert on realtime.messages to authenticated;
grant select on all tables in schema public to anon, authenticated;
alter default privileges in schema public grant select on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
grant usage on all sequences in schema realtime to authenticated;
-- pg_net stand-in: records requests instead of sending them.
create schema net;
create table net.calls (id bigserial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.calls (url, body, headers) values (url, body, headers) returning id $$;
