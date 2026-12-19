-- Nines: schema, row-level security, and the referee functions.
-- Every write goes through a security-definer function; tables are read-only to the API.
-- Solutions live in the private schema, which the Supabase API never exposes.

create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  badge_colour int not null default 1 check (badge_colour between 1 and 6),
  created_at timestamptz not null default now(),
  username_changed_at timestamptz not null default now()
);

create table private.username_holds (
  username text primary key,
  user_id uuid not null,
  until timestamptz not null
);

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now()
);
create unique index friend_requests_one_pending on public.friend_requests (from_id, to_id) where status = 'pending';
create index on public.friend_requests (to_id) where status = 'pending';

create table public.friendships (
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index on public.friendships (user_b);

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  primary key (blocker_id, blocked_id)
);

create table private.puzzles (
  id bigserial primary key,
  givens text not null unique check (length(givens) = 81),
  solution text not null check (length(solution) = 81),
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  hardest_technique text,
  givens_count int not null
);
create index on private.puzzles (difficulty);

create table private.puzzle_history (
  user_id uuid not null,
  puzzle_id bigint not null,
  played_at timestamptz not null default now(),
  primary key (user_id, puzzle_id)
);

-- Solo games are played in the browser; finished results are stored for stats.
create table public.solo_results (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  elapsed_ms int not null check (elapsed_ms >= 0),
  mistakes int not null default 0,
  hints int not null default 0,
  won boolean not null,
  finished_at timestamptz not null default now()
);
create index on public.solo_results (user_id, difficulty, finished_at);

create table public.match_requests (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles (id) on delete cascade,
  mode text not null check (mode in ('versus', 'coop')),
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  mistake_limit int not null check (mistake_limit in (1, 3, 5)),
  time_limit_min int check (time_limit_min in (10, 20, 30)),
  status text not null default 'open' check (status in ('open', 'started', 'cancelled', 'expired', 'declined')),
  match_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);
create index on public.match_requests (status, expires_at);

create table public.match_invitees (
  request_id uuid not null references public.match_requests (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  response text not null default 'waiting' check (response in ('waiting', 'joined', 'declined')),
  primary key (request_id, user_id)
);
create index on public.match_invitees (user_id);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references public.match_requests (id) on delete set null,
  mode text not null check (mode in ('versus', 'coop')),
  difficulty text not null,
  mistake_limit int not null,
  time_limit_min int,
  givens text not null,
  empty_cells int not null,
  status text not null default 'playing' check (status in ('playing', 'finished')),
  starts_at timestamptz not null,
  ended_at timestamptz,
  paused_at timestamptz,
  pause_total interval not null default interval '0',
  winner_id uuid references public.profiles (id),
  result text, -- versus: win, draw, void. coop: solved, mistakes, time, abandoned
  team_correct int not null default 0,
  team_mistakes int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.matches (status);

alter table public.match_requests
  add constraint match_requests_match_fk foreign key (match_id) references public.matches (id) on delete set null;

create table private.match_solutions (
  match_id uuid primary key references public.matches (id) on delete cascade,
  solution text not null
);

create table public.match_players (
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  colour int not null,
  correct_cells int not null default 0,
  mistakes int not null default 0,
  pauses_used int not null default 0,
  last_seq int not null default 0,
  last_seen timestamptz not null default now(),
  finished_ms int,
  outcome text check (outcome in ('won', 'lost', 'draw', 'left', 'void')),
  primary key (match_id, user_id)
);
create index on public.match_players (user_id);

create table public.match_moves (
  id bigserial primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  seq int not null,
  cell int not null check (cell between 0 and 80),
  digit int not null check (digit between 1 and 9),
  correct boolean not null,
  server_ms int not null,
  created_at timestamptz not null default now(),
  unique (match_id, user_id, seq)
);
create index on public.match_moves (match_id, created_at);

-- ---------------------------------------------------------------- helpers

create or replace function public.is_match_player(mid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.match_players where match_id = mid and user_id = auth.uid());
$$;

create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where user_a = least(a, b) and user_b = greatest(a, b));
$$;

create or replace function private.me() returns uuid language plpgsql stable as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  return auth.uid();
end $$;

-- Send a Supabase Realtime broadcast on a private channel.
create or replace function private.notify(topic text, event text, payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(payload, event, topic, true);
exception when others then
  -- Realtime is a speed-up; the database is the record. Never fail a move over it.
  raise warning 'realtime.send failed: %', sqlerrm;
end $$;

create or replace function private.notify_lobby(rid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select from_id into r from public.match_requests where id = rid;
  perform private.notify('user:' || r.from_id, 'lobby', jsonb_build_object('request_id', rid));
  for r in select user_id from public.match_invitees where request_id = rid loop
    perform private.notify('user:' || r.user_id, 'lobby', jsonb_build_object('request_id', rid));
  end loop;
end $$;

-- Validity-preserving shuffle: relabel digits, shuffle rows/cols within bands, bands, stacks, transpose.
create or replace function private.transform_puzzle(g text, s text, out givens text, out solution text)
language plpgsql volatile as $$
declare
  digits int[] := array(select x from generate_series(1, 9) x order by random());
  rows int[]; cols int[];
  transpose boolean := random() < 0.5;
  r int; c int; src int; dst int; gv int; sv int;
  ga text[] := array_fill('0'::text, array[81]);
  sa text[] := array_fill('0'::text, array[81]);
begin
  select array_agg(band * 3 + i order by bo, io) into rows
    from (select band, row_number() over () bo from (select band from generate_series(0, 2) band order by random()) b) bands,
         lateral (select i, row_number() over () io from (select i from generate_series(0, 2) i order by random()) ii) inner_rows;
  select array_agg(band * 3 + i order by bo, io) into cols
    from (select band, row_number() over () bo from (select band from generate_series(0, 2) band order by random()) b) bands,
         lateral (select i, row_number() over () io from (select i from generate_series(0, 2) i order by random()) ii) inner_cols;
  for r in 0..8 loop
    for c in 0..8 loop
      src := rows[r + 1] * 9 + cols[c + 1];
      dst := case when transpose then c * 9 + r else r * 9 + c end;
      gv := substr(g, src + 1, 1)::int;
      sv := substr(s, src + 1, 1)::int;
      ga[dst + 1] := case when gv = 0 then '0' else digits[gv]::text end;
      sa[dst + 1] := digits[sv]::text;
    end loop;
  end loop;
  givens := array_to_string(ga, '');
  solution := array_to_string(sa, '');
end $$;

-- ---------------------------------------------------------------- accounts

create or replace function public.username_available(name text)
returns boolean language plpgsql stable security definer set search_path = public, private as $$
declare n text := lower(trim(name));
begin
  if n !~ '^[a-z0-9_]{3,20}$' then return false; end if;
  if n = any (array['admin', 'administrator', 'support', 'help', 'nines', 'root', 'system', 'moderator', 'mod', 'staff', 'official', 'null', 'undefined', 'anonymous', 'guest', 'me', 'you']) then return false; end if;
  if exists (select 1 from public.profiles where username = n and id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000')) then return false; end if;
  if exists (select 1 from private.username_holds where username = n and until > now() and user_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000')) then return false; end if;
  return true;
end $$;

create or replace function public.claim_username(name text, colour int default 1)
returns public.profiles language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  n text := lower(trim(name));
  p public.profiles;
begin
  if n !~ '^[a-z0-9_]{3,20}$' then raise exception 'username_invalid'; end if;
  if colour not between 1 and 6 then raise exception 'colour_invalid'; end if;
  if not public.username_available(n) then raise exception 'username_taken'; end if;
  select * into p from public.profiles where id = uid for update;
  if not found then
    insert into public.profiles (id, username, badge_colour) values (uid, n, colour) returning * into p;
  elsif p.username = n then
    update public.profiles set badge_colour = colour where id = uid returning * into p;
  else
    if p.username_changed_at > now() - interval '30 days' then raise exception 'username_recently_changed'; end if;
    insert into private.username_holds (username, user_id, until) values (p.username, uid, now() + interval '30 days')
      on conflict (username) do update set user_id = excluded.user_id, until = excluded.until;
    update public.profiles set username = n, badge_colour = colour, username_changed_at = now() where id = uid returning * into p;
  end if;
  return p;
end $$;

create or replace function public.set_badge_colour(colour int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if colour not between 1 and 6 then raise exception 'colour_invalid'; end if;
  update public.profiles set badge_colour = colour where id = private.me();
end $$;

create or replace function public.delete_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  delete from auth.users where id = private.me();
end $$;

-- ---------------------------------------------------------------- friends

create or replace function public.find_player(name text)
returns table (id uuid, username text, badge_colour int, relation text)
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := private.me();
begin
  return query
    select p.id, p.username, p.badge_colour,
      case
        when p.id = uid then 'self'
        when public.are_friends(uid, p.id) then 'friend'
        when exists (select 1 from public.friend_requests f where f.from_id = uid and f.to_id = p.id and f.status = 'pending') then 'requested'
        when exists (select 1 from public.friend_requests f where f.from_id = p.id and f.to_id = uid and f.status = 'pending') then 'incoming'
        else 'none'
      end
    from public.profiles p
    where p.username = lower(trim(name))
      and not exists (select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = uid);
end $$;

create or replace function public.send_friend_request(name text)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  target uuid;
  rid uuid;
begin
  select id into target from public.profiles where username = lower(trim(name));
  if target is null or exists (select 1 from public.blocks where blocker_id = target and blocked_id = uid) then
    raise exception 'player_not_found';
  end if;
  if target = uid then raise exception 'cannot_add_self'; end if;
  if public.are_friends(uid, target) then raise exception 'already_friends'; end if;
  delete from public.blocks where blocker_id = uid and blocked_id = target;
  -- If they already asked us, adding them back accepts.
  select id into rid from public.friend_requests where from_id = target and to_id = uid and status = 'pending';
  if rid is not null then
    perform public.respond_friend_request(rid, true);
    return rid;
  end if;
  insert into public.friend_requests (from_id, to_id) values (uid, target)
    on conflict (from_id, to_id) where status = 'pending' do nothing
    returning id into rid;
  perform private.notify('user:' || target, 'friend_request', jsonb_build_object('id', rid));
  return rid;
end $$;

create or replace function public.respond_friend_request(request_id uuid, accept boolean)
returns void language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  r public.friend_requests;
begin
  select * into r from public.friend_requests where id = request_id and to_id = uid and status = 'pending' for update;
  if not found then raise exception 'request_not_found'; end if;
  update public.friend_requests set status = case when accept then 'accepted' else 'declined' end where id = r.id;
  if accept then
    insert into public.friendships (user_a, user_b) values (least(r.from_id, r.to_id), greatest(r.from_id, r.to_id))
      on conflict do nothing;
    perform private.notify('user:' || r.from_id, 'friend_accepted', jsonb_build_object('id', r.id));
  end if;
end $$;

create or replace function public.remove_friend(friend uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me();
begin
  delete from public.friendships where user_a = least(uid, friend) and user_b = greatest(uid, friend);
  perform private.notify('user:' || friend, 'friend_removed', jsonb_build_object('id', uid));
end $$;

create or replace function public.block_user(target uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me();
begin
  perform public.remove_friend(target);
  insert into public.blocks (blocker_id, blocked_id) values (uid, target) on conflict do nothing;
  update public.friend_requests set status = 'declined'
    where status = 'pending' and ((from_id = uid and to_id = target) or (from_id = target and to_id = uid));
  update public.match_requests m set status = 'cancelled'
    where m.status = 'open' and (
      (m.from_id = target and exists (select 1 from public.match_invitees i where i.request_id = m.id and i.user_id = uid))
      or (m.from_id = uid and exists (select 1 from public.match_invitees i where i.request_id = m.id and i.user_id = target)));
end $$;

-- Friends with their profile, for the Friends tab.
create or replace function public.my_friends()
returns table (id uuid, username text, badge_colour int, since timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.badge_colour, f.created_at
  from public.friendships f
  join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
  where auth.uid() in (f.user_a, f.user_b)
  order by p.username;
$$;

-- ---------------------------------------------------------------- solo

create or replace function public.record_solo_results(results jsonb)
returns int language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); n int;
begin
  insert into public.solo_results (id, user_id, difficulty, elapsed_ms, mistakes, hints, won, finished_at)
  select (r->>'id')::uuid, uid, r->>'difficulty', least((r->>'elapsedMs')::numeric, 86400000)::int,
         coalesce((r->>'mistakes')::int, 0), coalesce((r->>'hints')::int, 0), (r->>'won')::boolean,
         least(to_timestamp((r->>'finishedAt')::numeric / 1000), now())
  from jsonb_array_elements(results) r
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Stats for a profile page: solo per difficulty and head-to-head records.
create or replace function public.player_stats(player uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := coalesce(player, auth.uid());
  solo jsonb;
  h2h jsonb;
begin
  select coalesce(jsonb_object_agg(difficulty, s), '{}') into solo from (
    select difficulty, jsonb_build_object(
      'games', count(*),
      'wins', count(*) filter (where won),
      'best_ms', min(elapsed_ms) filter (where won),
      'avg_ms', (avg(elapsed_ms) filter (where won))::int,
      'streak', (select count(*) from public.solo_results r2
                  where r2.user_id = uid and r2.difficulty = r.difficulty and r2.won
                    and r2.finished_at > coalesce((select max(finished_at) from public.solo_results r3
                                                    where r3.user_id = uid and r3.difficulty = r.difficulty and not r3.won), '-infinity'))
    ) s
    from public.solo_results r where user_id = uid group by difficulty) x;

  select coalesce(jsonb_agg(row_to_json(h) order by h.games desc), '[]') into h2h from (
    select o.user_id as opponent_id, p.username, p.badge_colour,
      count(*) as games,
      count(*) filter (where me.outcome = 'won') as wins,
      count(*) filter (where me.outcome in ('lost', 'left')) as losses,
      count(*) filter (where me.outcome = 'draw') as draws
    from public.match_players me
    join public.matches m on m.id = me.match_id and m.mode = 'versus' and m.status = 'finished' and coalesce(m.result, '') <> 'void'
    join public.match_players o on o.match_id = me.match_id and o.user_id <> me.user_id
    join public.profiles p on p.id = o.user_id
    where me.user_id = uid
      and (uid = auth.uid() or o.user_id = auth.uid() or public.are_friends(auth.uid(), uid))
    group by o.user_id, p.username, p.badge_colour) h;

  return jsonb_build_object('solo', solo, 'head_to_head', h2h);
end $$;

-- ---------------------------------------------------------------- match requests

create or replace function public.create_match_request(
  friend_ids uuid[], mode text, difficulty text, mistake_limit int, time_limit_min int default null)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  rid uuid;
  f uuid;
begin
  if mode not in ('versus', 'coop') then raise exception 'mode_invalid'; end if;
  if mode = 'versus' and coalesce(array_length(friend_ids, 1), 0) <> 1 then raise exception 'versus_needs_one_friend'; end if;
  if mode = 'coop' and coalesce(array_length(friend_ids, 1), 0) not between 1 and 3 then raise exception 'coop_needs_1_to_3_friends'; end if;
  if mode = 'versus' and mistake_limit not in (1, 3) then raise exception 'mistake_limit_invalid'; end if;
  if mode = 'coop' and mistake_limit not in (3, 5) then raise exception 'mistake_limit_invalid'; end if;
  if mode = 'versus' then time_limit_min := null; end if;
  foreach f in array friend_ids loop
    if not public.are_friends(uid, f) then raise exception 'not_friends'; end if;
  end loop;
  -- One open request at a time per sender.
  update public.match_requests set status = 'cancelled' where from_id = uid and status = 'open';
  insert into public.match_requests (from_id, mode, difficulty, mistake_limit, time_limit_min)
    values (uid, mode, difficulty, mistake_limit, time_limit_min) returning id into rid;
  insert into public.match_invitees (request_id, user_id) select rid, unnest(friend_ids);
  foreach f in array friend_ids loop
    perform private.notify('user:' || f, 'match_request', jsonb_build_object('request_id', rid));
  end loop;
  return rid;
end $$;

create or replace function public.respond_match_request(request_id uuid, join_it boolean)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  r public.match_requests;
  waiting int; joined int;
  mid uuid;
begin
  select * into r from public.match_requests where id = request_id for update;
  if not found or not exists (select 1 from public.match_invitees where match_invitees.request_id = r.id and user_id = uid) then
    raise exception 'request_not_found';
  end if;
  if r.status <> 'open' or r.expires_at < now() then raise exception 'request_closed'; end if;
  update public.match_invitees set response = case when join_it then 'joined' else 'declined' end
    where match_invitees.request_id = r.id and user_id = uid;
  select count(*) filter (where response = 'waiting'), count(*) filter (where response = 'joined')
    into waiting, joined from public.match_invitees where match_invitees.request_id = r.id;
  if waiting = 0 then
    if joined = 0 or (r.mode = 'versus' and not join_it) then
      update public.match_requests set status = 'declined' where id = r.id;
    else
      mid := private.start_match(r.id);
    end if;
  end if;
  perform private.notify_lobby(r.id);
  return mid;
end $$;

create or replace function public.cancel_match_request(request_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
begin
  update public.match_requests set status = 'cancelled' where id = request_id and from_id = private.me() and status = 'open';
  if found then perform private.notify_lobby(request_id); end if;
end $$;

-- Sender starts a co-op game with whoever has joined so far.
create or replace function public.start_now(request_id uuid)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare r public.match_requests; mid uuid;
begin
  select * into r from public.match_requests where id = request_id and from_id = private.me() and status = 'open' for update;
  if not found then raise exception 'request_not_found'; end if;
  if not exists (select 1 from public.match_invitees i where i.request_id = r.id and response = 'joined') then raise exception 'nobody_joined'; end if;
  update public.match_invitees i set response = 'declined' where i.request_id = r.id and response = 'waiting';
  mid := private.start_match(r.id);
  perform private.notify_lobby(r.id);
  return mid;
end $$;

create or replace function private.start_match(rid uuid)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  r public.match_requests;
  pz private.puzzles;
  t record;
  mid uuid;
  players uuid[];
  i int;
begin
  select * into r from public.match_requests where id = rid for update;
  players := array[r.from_id] || array(select user_id from public.match_invitees where request_id = rid and response = 'joined' order by user_id);
  -- A puzzle none of the players has had in 90 days, if there is one.
  select * into pz from private.puzzles p
    where p.difficulty = r.difficulty
      and not exists (select 1 from private.puzzle_history h where h.puzzle_id = p.id and h.user_id = any (players) and h.played_at > now() - interval '90 days')
    order by random() limit 1;
  if not found then
    select * into pz from private.puzzles p where p.difficulty = r.difficulty order by random() limit 1;
  end if;
  if not found then raise exception 'puzzle_library_empty'; end if;
  t := private.transform_puzzle(pz.givens, pz.solution);
  insert into public.matches (request_id, mode, difficulty, mistake_limit, time_limit_min, givens, empty_cells, starts_at)
    values (rid, r.mode, r.difficulty, r.mistake_limit, case when r.mode = 'versus' then 60 else r.time_limit_min end,
            t.givens, 81 - pz.givens_count, now() + interval '3 seconds')
    returning id into mid;
  insert into private.match_solutions (match_id, solution) values (mid, t.solution);
  for i in 1 .. array_length(players, 1) loop
    insert into public.match_players (match_id, user_id, colour) values (mid, players[i], i);
    insert into private.puzzle_history (user_id, puzzle_id) values (players[i], pz.id)
      on conflict (user_id, puzzle_id) do update set played_at = now();
  end loop;
  update public.match_requests set status = 'started', match_id = mid where id = rid;
  perform private.notify('match:' || mid, 'match_started', jsonb_build_object('match_id', mid));
  for i in 1 .. array_length(players, 1) loop
    perform private.notify('user:' || players[i], 'match_started', jsonb_build_object('match_id', mid, 'request_id', rid));
  end loop;
  return mid;
end $$;

-- ---------------------------------------------------------------- the referee

-- Milliseconds on the official match clock.
create or replace function private.match_ms(m public.matches) returns int language sql stable as $$
  select greatest(0, (extract(epoch from (coalesce(m.paused_at, now()) - m.starts_at - m.pause_total)) * 1000))::int;
$$;

create or replace function private.end_match(mid uuid, how text, winner uuid default null)
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches;
begin
  update public.matches set status = 'finished', ended_at = now(), result = how, winner_id = winner, paused_at = null
    where id = mid and status = 'playing' returning * into m;
  if not found then return; end if;
  if m.mode = 'versus' then
    update public.match_players set outcome = case
        when how = 'void' then 'void'
        when how = 'draw' then 'draw'
        when user_id = winner then 'won'
        when outcome = 'left' then 'left'
        else 'lost' end
      where match_id = mid;
  else
    update public.match_players set outcome = case
        when outcome = 'left' then 'left'
        when how = 'solved' then 'won' else 'lost' end
      where match_id = mid;
  end if;
  perform private.notify('match:' || mid, 'match_ended', jsonb_build_object('result', how, 'winner_id', winner));
end $$;

create or replace function public.submit_move(match_id uuid, seq int, cell int, digit int)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  m public.matches;
  me public.match_players;
  sol text;
  ok boolean;
  ms int;
  recent int;
begin
  select * into me from public.match_players p where p.match_id = submit_move.match_id and p.user_id = uid for update;
  if not found then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = submit_move.match_id;
  if m.status <> 'playing' then raise exception 'match_not_playing'; end if;
  if now() < m.starts_at then raise exception 'match_not_started'; end if;
  if m.paused_at is not null then raise exception 'match_paused'; end if;
  if me.outcome is not null then raise exception 'player_done'; end if;
  if cell not between 0 and 80 or digit not between 1 and 9 then raise exception 'move_invalid'; end if;
  if substr(m.givens, cell + 1, 1) <> '0' then raise exception 'cell_is_given'; end if;
  if seq <> me.last_seq + 1 then raise exception 'seq_out_of_order'; end if;
  select count(*) into recent from public.match_moves mv
    where mv.match_id = m.id and mv.user_id = uid and mv.created_at > now() - interval '1 second';
  if recent >= 20 then raise exception 'too_many_moves'; end if;

  -- Correct digits lock: in co-op for everyone, in versus for the player who placed it.
  if exists (select 1 from public.match_moves mv
             where mv.match_id = m.id and mv.cell = submit_move.cell and mv.correct
               and (m.mode = 'coop' or mv.user_id = uid)) then
    update public.match_players set last_seq = seq, last_seen = now() where match_players.match_id = m.id and user_id = uid;
    return jsonb_build_object('correct', false, 'locked', true, 'mistakes', case when m.mode = 'coop' then m.team_mistakes else me.mistakes end,
      'by', (select p.username from public.match_moves mv join public.profiles p on p.id = mv.user_id
             where mv.match_id = m.id and mv.cell = submit_move.cell and mv.correct limit 1),
      'digit', (select mv.digit from public.match_moves mv where mv.match_id = m.id and mv.cell = submit_move.cell and mv.correct limit 1));
  end if;

  select solution into sol from private.match_solutions s where s.match_id = m.id;
  ok := substr(sol, cell + 1, 1)::int = digit;
  ms := private.match_ms(m);
  insert into public.match_moves (match_id, user_id, seq, cell, digit, correct, server_ms)
    values (m.id, uid, seq, cell, digit, ok, ms);

  update public.match_players set
      last_seq = seq, last_seen = now(),
      correct_cells = correct_cells + case when ok then 1 else 0 end,
      mistakes = mistakes + case when ok then 0 else 1 end
    where match_players.match_id = m.id and user_id = uid
    returning * into me;

  if m.mode = 'coop' then
    update public.matches set
        team_correct = team_correct + case when ok then 1 else 0 end,
        team_mistakes = team_mistakes + case when ok then 0 else 1 end
      where id = m.id returning * into m;
    perform private.notify('match:' || m.id, 'move', jsonb_build_object(
      'cell', cell, 'digit', case when ok then digit else null end, 'by', uid, 'correct', ok,
      'team_correct', m.team_correct, 'team_mistakes', m.team_mistakes));
    if m.team_correct >= m.empty_cells then
      update public.match_players set finished_ms = ms where match_players.match_id = m.id;
      perform private.end_match(m.id, 'solved');
    elsif m.team_mistakes >= m.mistake_limit then
      perform private.end_match(m.id, 'mistakes');
    end if;
    return jsonb_build_object('correct', ok, 'mistakes', m.team_mistakes, 'finished', m.team_correct >= m.empty_cells, 'server_ms', ms);
  end if;

  -- Versus: only progress goes to the opponent, never digits or cells.
  perform private.notify('match:' || m.id, 'progress', jsonb_build_object(
    'user_id', uid, 'correct_cells', me.correct_cells, 'mistakes', me.mistakes));
  if me.correct_cells >= m.empty_cells then
    update public.match_players set finished_ms = ms where match_players.match_id = m.id and user_id = uid;
    perform private.end_match(m.id, 'win', uid);
  elsif me.mistakes >= m.mistake_limit then
    perform private.end_match(m.id, 'win', (select user_id from public.match_players p where p.match_id = m.id and p.user_id <> uid limit 1));
  end if;
  return jsonb_build_object('correct', ok, 'mistakes', me.mistakes, 'finished', me.correct_cells >= m.empty_cells, 'server_ms', ms);
end $$;

-- After a versus result, the slower player may finish the board for their own time.
create or replace function public.finish_anyway_move(match_id uuid, cell int, digit int)
returns boolean language plpgsql stable security definer set search_path = public, private as $$
declare m public.matches;
begin
  if not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = match_id;
  if m.status <> 'finished' then raise exception 'match_not_finished'; end if;
  return (select substr(solution, cell + 1, 1)::int = digit from private.match_solutions s where s.match_id = finish_anyway_move.match_id);
end $$;

create or replace function public.heartbeat(match_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.match_players set last_seen = now() where match_players.match_id = heartbeat.match_id and user_id = auth.uid();
$$;

create or replace function public.pause_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; me public.match_players;
begin
  select * into m from public.matches where id = match_id for update;
  if m.mode <> 'coop' then raise exception 'no_pause_in_versus'; end if;
  if m.status <> 'playing' or m.paused_at is not null or now() < m.starts_at then raise exception 'cannot_pause'; end if;
  select * into me from public.match_players p where p.match_id = m.id and p.user_id = uid for update;
  if not found then raise exception 'not_in_match'; end if;
  if me.pauses_used >= 3 then raise exception 'no_pauses_left'; end if;
  update public.match_players set pauses_used = pauses_used + 1 where match_players.match_id = m.id and user_id = uid;
  update public.matches set paused_at = now() where id = m.id;
  perform private.notify('match:' || m.id, 'paused', jsonb_build_object('by', uid, 'until', now() + interval '2 minutes'));
end $$;

create or replace function public.resume_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches;
begin
  if not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  update public.matches set pause_total = pause_total + (now() - paused_at), paused_at = null
    where id = match_id and paused_at is not null returning * into m;
  if found then perform private.notify('match:' || m.id, 'resumed', jsonb_build_object('ms', private.match_ms(m))); end if;
end $$;

create or replace function public.forfeit_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; other uuid; ms int;
begin
  select * into m from public.matches where id = match_id for update;
  if not found or not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  if m.status <> 'playing' then return; end if;
  update public.match_players set outcome = 'left' where match_players.match_id = m.id and user_id = uid;
  perform private.notify('match:' || m.id, 'player_left', jsonb_build_object('user_id', uid));
  if m.mode = 'versus' then
    select user_id into other from public.match_players p where p.match_id = m.id and p.user_id <> uid;
    ms := private.match_ms(m);
    perform private.end_match(m.id, case when ms < 30000 then 'void' else 'win' end, case when ms < 30000 then null else other end);
  elsif not exists (select 1 from public.match_players p where p.match_id = m.id and p.outcome is null) then
    perform private.end_match(m.id, 'abandoned');
  end if;
end $$;

-- Everything a player may see of a match, for first load and reconnect.
create or replace function public.match_state(match_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches;
begin
  if not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = match_id;
  return jsonb_build_object(
    'match', to_jsonb(m) - 'request_id',
    'now', now(),
    'server_ms', private.match_ms(m),
    'players', (select jsonb_agg(jsonb_build_object(
        'user_id', p.user_id, 'username', pr.username, 'badge_colour', pr.badge_colour, 'colour', p.colour,
        'correct_cells', p.correct_cells, 'mistakes', p.mistakes, 'finished_ms', p.finished_ms,
        'outcome', p.outcome, 'pauses_used', p.pauses_used, 'last_seq', p.last_seq) order by p.colour)
      from public.match_players p join public.profiles pr on pr.id = p.user_id where p.match_id = m.id),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', mv.user_id, 'seq', mv.seq, 'cell', mv.cell, 'digit', mv.digit, 'correct', mv.correct) order by mv.id), '[]')
      from public.match_moves mv
      where mv.match_id = m.id and (m.mode = 'coop' or mv.user_id = uid)),
    -- The solution only after the match is over.
    'solution', case when m.status = 'finished' then (select solution from private.match_solutions s where s.match_id = m.id) end
  );
end $$;

create or replace function public.rematch(match_id uuid)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; others uuid[];
begin
  if not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = match_id;
  others := array(select user_id from public.match_players p where p.match_id = m.id and p.user_id <> uid);
  return public.create_match_request(others, m.mode, m.difficulty, m.mistake_limit, case when m.mode = 'coop' then m.time_limit_min end);
end $$;

-- ---------------------------------------------------------------- scheduled sweeps

create or replace function private.sweep_requests()
returns void language plpgsql security definer set search_path = public, private as $$
declare r record;
begin
  for r in update public.match_requests set status = 'expired' where status = 'open' and expires_at < now() returning id loop
    perform private.notify_lobby(r.id);
  end loop;
end $$;

create or replace function private.sweep_matches()
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches; p record; other uuid; ms int; best record;
begin
  -- Resume co-op pauses after 2 minutes.
  update public.matches set pause_total = pause_total + (now() - paused_at), paused_at = null
    where status = 'playing' and paused_at < now() - interval '2 minutes';

  -- Players gone for over 60 seconds.
  for p in select mp.match_id, mp.user_id from public.match_players mp join public.matches mm on mm.id = mp.match_id
           where mm.status = 'playing' and mm.starts_at < now() and mp.outcome is null and mp.last_seen < now() - interval '60 seconds' loop
    select * into m from public.matches where id = p.match_id for update;
    if m.status <> 'playing' then continue; end if;
    update public.match_players set outcome = 'left' where match_id = p.match_id and user_id = p.user_id;
    perform private.notify('match:' || m.id, 'player_left', jsonb_build_object('user_id', p.user_id));
    if m.mode = 'versus' then
      select user_id into other from public.match_players x where x.match_id = m.id and x.user_id <> p.user_id;
      ms := private.match_ms(m);
      perform private.end_match(m.id, case when ms < 30000 then 'void' else 'win' end, case when ms < 30000 then null else other end);
    elsif not exists (select 1 from public.match_players x where x.match_id = m.id and x.outcome is null) then
      perform private.end_match(m.id, 'abandoned');
    end if;
  end loop;

  -- Time limits (co-op setting, versus 60-minute cap).
  for m in select * from public.matches where status = 'playing' and time_limit_min is not null and paused_at is null
           and now() > starts_at + pause_total + make_interval(mins => time_limit_min) loop
    if m.mode = 'coop' then
      perform private.end_match(m.id, 'time');
    else
      select (array_agg(user_id order by correct_cells desc, mistakes asc))[1] as leader,
             count(distinct (correct_cells, mistakes)) as distinct_scores
        into best from public.match_players where match_id = m.id;
      if best.distinct_scores = 1 then perform private.end_match(m.id, 'draw');
      else perform private.end_match(m.id, 'win', best.leader); end if;
    end if;
  end loop;
end $$;

create or replace function private.prune_moves()
returns void language sql security definer set search_path = public as $$
  delete from public.match_moves where created_at < now() - interval '30 days';
  delete from public.friend_requests where status <> 'pending' and created_at < now() - interval '30 days';
  delete from public.match_requests where status <> 'open' and created_at < now() - interval '30 days' and match_id is null;
$$;

-- Daily keep-alive from Vercel Cron, so the free project does not pause.
create or replace function public.keep_alive()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.profiles;
$$;

-- ---------------------------------------------------------------- row-level security

alter table public.profiles enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.blocks enable row level security;
alter table public.solo_results enable row level security;
alter table public.match_requests enable row level security;
alter table public.match_invitees enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
alter table public.match_moves enable row level security;

create policy "signed-in users read profiles" on public.profiles for select to authenticated using (true);
create policy "sender and receiver read friend requests" on public.friend_requests for select to authenticated
  using (auth.uid() in (from_id, to_id));
create policy "friends read their friendship" on public.friendships for select to authenticated
  using (auth.uid() in (user_a, user_b));
create policy "blocker reads blocks" on public.blocks for select to authenticated using (blocker_id = auth.uid());
create policy "owner reads solo results" on public.solo_results for select to authenticated using (user_id = auth.uid());

create or replace function public.is_request_party(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.match_requests r where r.id = rid and r.from_id = auth.uid())
      or exists (select 1 from public.match_invitees i where i.request_id = rid and i.user_id = auth.uid());
$$;

create policy "sender and invitees read requests" on public.match_requests for select to authenticated
  using (public.is_request_party(id));
create policy "sender and invitees read invitees" on public.match_invitees for select to authenticated
  using (public.is_request_party(request_id));
create policy "players read matches" on public.matches for select to authenticated using (public.is_match_player(id));
create policy "players read match players" on public.match_players for select to authenticated using (public.is_match_player(match_id));
-- The rule that keeps versus fair: an opponent's moves are never readable.
create policy "versus: own moves; co-op: all moves" on public.match_moves for select to authenticated
  using (
    public.is_match_player(match_id)
    and (user_id = auth.uid() or exists (select 1 from public.matches m where m.id = match_id and m.mode = 'coop'))
  );

-- Tables are written only through the functions above.
revoke insert, update, delete on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;

-- Functions: signed-in users only (keep_alive and username_available are open).
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function public.keep_alive() to anon;
revoke execute on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- realtime access rules

-- user:<id> is private to that user. match:<id> is for its players; only co-op players may send (cursors).
-- online is a Presence channel for every signed-in user.
create policy "nines: receive broadcasts" on realtime.messages for select to authenticated
  using (
    (select realtime.topic()) = 'user:' || auth.uid()::text
    or (select realtime.topic()) = 'online'
    or ((select realtime.topic()) like 'match:%'
        and public.is_match_player(nullif(substr((select realtime.topic()), 7), '')::uuid))
  );

create policy "nines: send cursors and presence" on realtime.messages for insert to authenticated
  with check (
    ((select realtime.topic()) = 'online' and extension = 'presence')
    or ((select realtime.topic()) like 'match:%'
        and exists (select 1 from public.matches m
                    where m.id = nullif(substr((select realtime.topic()), 7), '')::uuid
                      and m.mode = 'coop' and public.is_match_player(m.id)))
  );
