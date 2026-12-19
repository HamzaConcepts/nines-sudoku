-- 1) Player-to-player messages (reactions, co-op cursors) move to their own topic,
--    match:<id>:chat. Realtime checks the send rule once when a client joins, without
--    an event name, so a rule on "event" can never pass; and keeping clients off the
--    match:<id> topic means only the server can send scores and results there.
-- 2) A co-op player who drops off is "dropped", not "left", and is let back in when
--    their heartbeat returns. Versus players still forfeit.
-- 3) The grace period for a missing player is 90 seconds, because browsers slow
--    timers in background tabs.

create or replace function public.topic_match_id(t text)
returns uuid language sql immutable set search_path = '' as $$
  select case when t ~ '^match:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:chat)?$' then substr(t, 7, 36)::uuid end;
$$;

alter policy "nines: receive broadcasts" on realtime.messages
  using (
    (select realtime.topic()) = 'user:' || (select auth.uid())::text
    or (select realtime.topic()) = 'online'
    or public.is_match_player(public.topic_match_id((select realtime.topic())))
  );

alter policy "nines: send cursors and presence" on realtime.messages
  with check (
    ((select realtime.topic()) = 'online' and extension = 'presence')
    or ((select realtime.topic()) like '%:chat'
        and public.is_match_player(public.topic_match_id((select realtime.topic()))))
  );

alter table public.match_players drop constraint match_players_outcome_check;
alter table public.match_players add constraint match_players_outcome_check
  check (outcome in ('won', 'lost', 'draw', 'left', 'void', 'dropped'));

create or replace function public.heartbeat(match_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.matches;
begin
  update public.match_players set last_seen = now()
    where match_players.match_id = heartbeat.match_id and user_id = (select auth.uid());
  -- A dropped co-op player who comes back rejoins the board.
  select * into m from public.matches where id = heartbeat.match_id;
  if m.status = 'playing' and m.mode = 'coop' then
    update public.match_players set outcome = null
      where match_players.match_id = m.id and user_id = (select auth.uid()) and outcome = 'dropped';
    if found then
      perform private.notify('match:' || m.id, 'player_back', jsonb_build_object('user_id', (select auth.uid())));
    end if;
  end if;
end $$;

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
        when outcome in ('left', 'dropped') then 'left'
        else 'lost' end
      where match_id = mid;
  else
    update public.match_players set outcome = case
        when outcome in ('left', 'dropped') then 'left'
        when how = 'solved' then 'won' else 'lost' end
      where match_id = mid;
  end if;
  perform private.notify('match:' || mid, 'match_ended', jsonb_build_object('result', how, 'winner_id', winner));
end $$;

create or replace function private.sweep_matches()
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches; p record; other uuid; ms int; best record;
begin
  update public.matches set pause_total = pause_total + (now() - paused_at), paused_at = null
    where status = 'playing' and paused_at < now() - interval '2 minutes';

  for p in select mp.match_id, mp.user_id from public.match_players mp join public.matches mm on mm.id = mp.match_id
           where mm.status = 'playing' and mm.starts_at < now() and mp.outcome is null and mp.last_seen < now() - interval '90 seconds' loop
    select * into m from public.matches where id = p.match_id for update;
    if m.status <> 'playing' then continue; end if;
    if m.mode = 'versus' then
      update public.match_players set outcome = 'left' where match_id = p.match_id and user_id = p.user_id;
      perform private.notify('match:' || m.id, 'player_left', jsonb_build_object('user_id', p.user_id));
      select user_id into other from public.match_players x where x.match_id = m.id and x.user_id <> p.user_id;
      ms := private.match_ms(m);
      perform private.end_match(m.id, case when ms < 30000 then 'void' else 'win' end, case when ms < 30000 then null else other end);
    else
      update public.match_players set outcome = 'dropped' where match_id = p.match_id and user_id = p.user_id;
      perform private.notify('match:' || m.id, 'player_left', jsonb_build_object('user_id', p.user_id, 'dropped', true));
      -- Everyone gone for good: the game is over.
      if not exists (select 1 from public.match_players x where x.match_id = m.id and (x.outcome is null)) then
        if not exists (select 1 from public.match_players x where x.match_id = m.id and x.last_seen > now() - interval '10 minutes') then
          perform private.end_match(m.id, 'abandoned');
        end if;
      end if;
    end if;
  end loop;

  -- Co-op games where every player has been gone for 10 minutes.
  for m in select mm.* from public.matches mm where mm.status = 'playing' and mm.mode = 'coop'
           and not exists (select 1 from public.match_players x where x.match_id = mm.id and x.last_seen > now() - interval '10 minutes') loop
    perform private.end_match(m.id, 'abandoned');
  end loop;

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

-- A dropped co-op player can still move once they are back; submit_move checks outcome is null,
-- and heartbeat clears 'dropped' first. The client sends a heartbeat before resending moves.

revoke execute on function public.heartbeat(uuid) from public, anon;
grant execute on function public.heartbeat(uuid) to authenticated;
revoke execute on function private.sweep_matches() from public, anon, authenticated;
revoke execute on function private.end_match(uuid, text, uuid) from public, anon, authenticated;
