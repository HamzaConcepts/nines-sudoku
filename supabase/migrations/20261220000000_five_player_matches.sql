-- v1.1: matches for up to 5 players.
-- 1) Co-op and versus both take 1 to 4 invited friends (2 to 5 players).
-- 2) Versus with more than two players is a race: the first correct board wins.
--    A player who runs out of strikes, resigns or leaves is out, and the rest
--    play on. When only one player is left in, they win.
-- 3) A versus request no longer closes when one invitee says no; it starts with
--    whoever joined, like co-op, and the host can start early.
-- 4) Head-to-head records count 1-on-1 versus matches only.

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
  friend_ids := array(select distinct x from unnest(friend_ids) x where x <> uid);
  if coalesce(array_length(friend_ids, 1), 0) not between 1 and 4 then raise exception 'needs_1_to_4_friends'; end if;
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
    if joined = 0 then
      update public.match_requests set status = 'declined' where id = r.id;
    else
      mid := private.start_match(r.id);
    end if;
  end if;
  perform private.notify_lobby(r.id);
  return mid;
end $$;

-- Outcomes already set during a versus match (a player who went out) are kept.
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
        when user_id = winner then 'won'
        when outcome in ('left', 'dropped') then 'left'
        when outcome is not null then outcome
        when how = 'draw' then 'draw'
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

-- A versus player just went out ('mistakes', 'resigned' or 'left'). Ends the match
-- once one player or none is still in. Leaving in the first 30 seconds voids it.
create or replace function private.versus_settle(mid uuid, how text)
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches; still int; last_in uuid;
begin
  select * into m from public.matches where id = mid;
  if m.status <> 'playing' then return; end if;
  select count(*), (array_agg(user_id))[1] into still, last_in
    from public.match_players where match_id = mid and outcome is null;
  if still > 1 then return; end if;
  if still = 0 or (how = 'left' and private.match_ms(m) < 30000) then
    perform private.end_match(mid, 'void');
  else
    perform private.end_match(mid, case when how = 'resigned' then 'resigned' else 'win' end, last_in);
  end if;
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

  -- Versus: only progress goes to the others, never digits or cells.
  perform private.notify('match:' || m.id, 'progress', jsonb_build_object(
    'user_id', uid, 'correct_cells', me.correct_cells, 'mistakes', me.mistakes));
  if me.correct_cells >= m.empty_cells then
    update public.match_players set finished_ms = ms where match_players.match_id = m.id and user_id = uid;
    perform private.end_match(m.id, 'win', uid);
  elsif me.mistakes >= m.mistake_limit then
    -- Out of strikes: this player is out; the rest play on.
    update public.match_players set outcome = 'lost' where match_players.match_id = m.id and user_id = uid;
    perform private.notify('match:' || m.id, 'player_out', jsonb_build_object('user_id', uid, 'reason', 'mistakes'));
    perform private.versus_settle(m.id, 'mistakes');
  end if;
  return jsonb_build_object('correct', ok, 'mistakes', me.mistakes, 'finished', me.correct_cells >= m.empty_cells, 'server_ms', ms);
end $$;

create or replace function public.forfeit_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches;
begin
  select * into m from public.matches where id = match_id for update;
  if not found or not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  if m.status <> 'playing' then return; end if;
  -- Already out (e.g. out of strikes in versus): nothing changes.
  update public.match_players set outcome = 'left'
    where match_players.match_id = m.id and user_id = uid and (outcome is null or outcome = 'dropped');
  if not found then return; end if;
  perform private.notify('match:' || m.id, 'player_left', jsonb_build_object('user_id', uid));
  if m.mode = 'versus' then
    perform private.versus_settle(m.id, 'left');
  elsif not exists (select 1 from public.match_players p where p.match_id = m.id and p.outcome is null) then
    perform private.end_match(m.id, 'abandoned');
  end if;
end $$;

-- Resign: versus is a loss at any point (unlike leaving, which is void in the first 30 s).
create or replace function public.resign_match(match_id uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches;
begin
  select * into m from public.matches where id = match_id for update;
  if not found or not public.is_match_player(match_id) then raise exception 'not_in_match'; end if;
  if m.status <> 'playing' then return; end if;
  if m.mode = 'coop' then
    perform public.forfeit_match(match_id);
    return;
  end if;
  update public.match_players set outcome = 'lost'
    where match_players.match_id = m.id and user_id = uid and outcome is null;
  if not found then return; end if;
  perform private.notify('match:' || m.id, 'player_out', jsonb_build_object('user_id', uid, 'reason', 'resigned'));
  perform private.versus_settle(m.id, 'resigned');
end $$;

create or replace function private.sweep_matches()
returns void language plpgsql security definer set search_path = public, private as $$
declare m public.matches; p record; best record;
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
      perform private.versus_settle(m.id, 'left');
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

-- Head to head counts 1-on-1 versus matches only; a race of five is not a duel.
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
      and (select count(*) from public.match_players n where n.match_id = m.id) = 2
      and (uid = auth.uid() or o.user_id = auth.uid() or public.are_friends(auth.uid(), uid))
    group by o.user_id, p.username, p.badge_colour) h;

  return jsonb_build_object('solo', solo, 'head_to_head', h2h);
end $$;

revoke execute on function private.versus_settle(uuid, text) from public, anon, authenticated;
revoke execute on function private.end_match(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function private.sweep_matches() from public, anon, authenticated;
