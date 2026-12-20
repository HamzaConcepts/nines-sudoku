-- No automatic removals (Hamza, 2026-12-20): this app is for friends, so nobody is
-- taken out of a match for being away or disconnected. A player only leaves a match
-- by pressing Leave or Resign (or, in versus, by running out of strikes).
-- 1) sweep_matches no longer marks quiet players 'left' (versus) or 'dropped' (co-op),
--    and no longer ends co-op games when everyone has been away for 10 minutes.
--    It still ends paused-too-long pauses and the time limits.
-- 2) The busy check only counts a match you are actually on: one whose screen has sent
--    a heartbeat in the last 2 minutes. Otherwise closing the tab would lock you out of
--    new matches, since nothing removes you any more. The old match stays open and you
--    can go back to it.

create or replace function private.sweep_matches()
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches; best record;
begin
  update public.matches set pause_total = pause_total + (now() - paused_at), paused_at = null
    where status = 'playing' and paused_at < now() - interval '2 minutes';

  -- Time limits (co-op setting, versus 60-minute cap). In versus the leader among
  -- the players still in wins; players tied for the lead draw and the rest lose.
  for m in select * from public.matches where status = 'playing' and time_limit_min is not null and paused_at is null
           and now() > starts_at + pause_total + make_interval(mins => time_limit_min) loop
    if m.mode = 'coop' then
      perform private.end_match(m.id, 'time');
    else
      select (array_agg(user_id order by correct_cells desc, mistakes asc))[1] as leader,
             max(correct_cells) as top_cells,
             min(mistakes) filter (where correct_cells = (select max(correct_cells) from public.match_players x where x.match_id = m.id and x.outcome is null)) as top_mistakes
        into best from public.match_players where match_id = m.id and outcome is null;
      if best.leader is null then
        perform private.end_match(m.id, 'void');
      elsif (select count(*) from public.match_players where match_id = m.id and outcome is null
             and correct_cells = best.top_cells and mistakes = best.top_mistakes) > 1 then
        update public.match_players set outcome = 'lost'
          where match_id = m.id and outcome is null and (correct_cells, mistakes) <> (best.top_cells, best.top_mistakes);
        perform private.end_match(m.id, 'draw');
      else
        perform private.end_match(m.id, 'win', best.leader);
      end if;
    end if;
  end loop;
end $$;

revoke execute on function private.sweep_matches() from public, anon, authenticated;

create or replace function private.in_live_match(uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.match_players mp join public.matches m on m.id = mp.match_id
    where mp.user_id = uid and m.status = 'playing' and mp.outcome is null
      and mp.last_seen > now() - interval '2 minutes');
$$;

revoke execute on function private.in_live_match(uuid) from public, anon, authenticated;
