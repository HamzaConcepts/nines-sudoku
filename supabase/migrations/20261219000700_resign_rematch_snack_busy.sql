-- 1) "Snack Size" level: 18 blanks. Allowed wherever a difficulty is stored.
-- 2) Resign: an explicit loss in versus (never voided), leaving in co-op.
-- 3) Rematch: tells the other players on the match topic, and if they already
--    asked for a rematch, accepts theirs instead of making a second request.
-- 4) Busy check: no new or joined request while you are still playing a match.

alter table private.puzzles drop constraint puzzles_difficulty_check;
alter table private.puzzles add constraint puzzles_difficulty_check
  check (difficulty in ('snack', 'easy', 'medium', 'hard', 'expert'));
alter table public.solo_results drop constraint solo_results_difficulty_check;
alter table public.solo_results add constraint solo_results_difficulty_check
  check (difficulty in ('snack', 'easy', 'medium', 'hard', 'expert'));
alter table public.match_requests drop constraint match_requests_difficulty_check;
alter table public.match_requests add constraint match_requests_difficulty_check
  check (difficulty in ('snack', 'easy', 'medium', 'hard', 'expert'));

-- Is this player still in a match that is being played?
create or replace function private.in_live_match(uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.match_players mp join public.matches m on m.id = mp.match_id
    where mp.user_id = uid and m.status = 'playing' and mp.outcome is null);
$$;

create or replace function public.create_match_request(
  friend_ids uuid[], mode text, difficulty text, mistake_limit int, time_limit_min int default null)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  rid uuid;
  f uuid;
begin
  if mode not in ('versus', 'coop') then raise exception 'mode_invalid'; end if;
  if difficulty not in ('snack', 'easy', 'medium', 'hard', 'expert') then raise exception 'difficulty_invalid'; end if;
  if mode = 'versus' and coalesce(array_length(friend_ids, 1), 0) <> 1 then raise exception 'versus_needs_one_friend'; end if;
  if mode = 'coop' and coalesce(array_length(friend_ids, 1), 0) not between 1 and 3 then raise exception 'coop_needs_1_to_3_friends'; end if;
  if mode = 'versus' and mistake_limit not in (1, 3) then raise exception 'mistake_limit_invalid'; end if;
  if mode = 'coop' and mistake_limit not in (3, 5) then raise exception 'mistake_limit_invalid'; end if;
  if mode = 'versus' then time_limit_min := null; end if;
  if private.in_live_match(uid) then raise exception 'finish_your_match'; end if;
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
  if join_it and private.in_live_match(uid) then raise exception 'finish_your_match'; end if;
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

-- Resign: versus is a loss at any point (unlike leaving, which is void in the first 30 s).
create or replace function public.resign_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; other uuid;
begin
  select * into m from public.matches where id = match_id for update;
  if not found or not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  if m.status <> 'playing' then return; end if;
  if m.mode = 'coop' then
    perform public.forfeit_match(match_id);
    return;
  end if;
  update public.match_players set outcome = 'lost' where match_players.match_id = m.id and user_id = uid;
  select user_id into other from public.match_players p where p.match_id = m.id and p.user_id <> uid;
  perform private.end_match(m.id, 'resigned', other);
end $$;

create or replace function public.rematch(match_id uuid)
returns uuid language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; others uuid[]; rid uuid;
begin
  if not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = match_id;
  others := array(select user_id from public.match_players p where p.match_id = m.id and p.user_id <> uid);
  -- Someone from this match already asked: join theirs.
  select r.id into rid from public.match_requests r
    join public.match_invitees i on i.request_id = r.id and i.user_id = uid and i.response = 'waiting'
    where r.status = 'open' and r.expires_at > now() and r.from_id = any (others)
      and r.created_at >= coalesce(m.ended_at, m.created_at)
    order by r.created_at desc limit 1;
  if rid is not null then
    perform public.respond_match_request(rid, true);
    return rid;
  end if;
  rid := public.create_match_request(others, m.mode, m.difficulty, m.mistake_limit, case when m.mode = 'coop' then m.time_limit_min end);
  perform private.notify('match:' || m.id, 'rematch_offer', jsonb_build_object('request_id', rid, 'from', uid));
  return rid;
end $$;

revoke execute on function private.in_live_match(uuid) from public, anon, authenticated;
revoke execute on function public.resign_match(uuid) from public, anon;
grant execute on function public.resign_match(uuid) to authenticated;
revoke execute on function public.rematch(uuid) from public, anon;
grant execute on function public.rematch(uuid) to authenticated;

-- 5) A request closes when its host leaves the lobby. The lobby page pings every
--    10 seconds; the sweep (every 30 s) cancels requests whose host has been gone 45 s.
alter table public.match_requests add column host_seen timestamptz not null default now();

create or replace function public.lobby_heartbeat(request_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.match_requests set host_seen = now()
    where id = lobby_heartbeat.request_id and from_id = (select auth.uid()) and status = 'open';
$$;

create or replace function private.sweep_requests()
returns void language plpgsql security definer set search_path = public, private as $$
declare r record;
begin
  for r in update public.match_requests set status = 'expired' where status = 'open' and expires_at < now() returning id loop
    perform private.notify_lobby(r.id);
  end loop;
  for r in update public.match_requests set status = 'cancelled' where status = 'open' and host_seen < now() - interval '45 seconds' returning id loop
    perform private.notify_lobby(r.id);
  end loop;
end $$;

revoke execute on function public.lobby_heartbeat(uuid) from public, anon;
grant execute on function public.lobby_heartbeat(uuid) to authenticated;
revoke execute on function private.sweep_requests() from public, anon, authenticated;
