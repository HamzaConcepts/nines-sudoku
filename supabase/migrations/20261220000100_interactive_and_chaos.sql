-- v1.2: livelier versus.
-- 1) "Interactive" versus (a checkbox on the request). The server adds cues to the
--    match channel, never digits:
--      progress  gains 'box' (the 3x3 box of the move, 0-8) and 'streak' (quick
--                correct moves in a row, for the momentum flame);
--      milestone {user_id, units: [{kind: row|col|box, n: 1-9}]} when a player
--                completes a row, column or box on their own board.
--    The final-stretch alert is worked out by the app from progress.
-- 2) "Chaos" mode: interactive versus plus power-ups. Completing a box earns one
--    at random (fog or peek, hold up to 3). use_powerup spends one:
--      fog   blurs everyone else's notes for 10 seconds;
--      peek  answers with every opponent's exact progress (the app shows it briefly).
--    Chaos matches are stored as mode 'versus' with chaos = true, so every
--    versus rule (strikes, races of 2-5, resign, sweeps, stats) applies unchanged.

alter table public.match_requests
  add column interactive boolean not null default false,
  add column chaos boolean not null default false;
alter table public.matches
  add column interactive boolean not null default false,
  add column chaos boolean not null default false;
alter table public.match_players
  add column streak int not null default 0,
  add column last_correct_ms int,
  add column powerups text[] not null default '{}';

-- The request takes two new settings. Drop the old signature so calls stay unambiguous.
drop function if exists public.create_match_request(uuid[], text, text, int, int);
create or replace function public.create_match_request(
  friend_ids uuid[], mode text, difficulty text, mistake_limit int, time_limit_min int default null,
  interactive boolean default false, chaos boolean default false)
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
  -- Interactive and Chaos are versus settings; Chaos always has the cues.
  interactive := mode = 'versus' and (coalesce(interactive, false) or coalesce(chaos, false));
  chaos := mode = 'versus' and coalesce(chaos, false);
  if private.in_live_match(uid) then raise exception 'finish_your_match'; end if;
  foreach f in array friend_ids loop
    if not public.are_friends(uid, f) then raise exception 'not_friends'; end if;
  end loop;
  -- One open request at a time per sender.
  update public.match_requests set status = 'cancelled' where from_id = uid and status = 'open';
  insert into public.match_requests (from_id, mode, difficulty, mistake_limit, time_limit_min, interactive, chaos)
    values (uid, mode, difficulty, mistake_limit, time_limit_min, create_match_request.interactive, create_match_request.chaos)
    returning id into rid;
  insert into public.match_invitees (request_id, user_id) select rid, unnest(friend_ids);
  foreach f in array friend_ids loop
    perform private.notify('user:' || f, 'match_request', jsonb_build_object('request_id', rid));
  end loop;
  return rid;
end $$;
revoke execute on function public.create_match_request(uuid[], text, text, int, int, boolean, boolean) from public, anon;
grant execute on function public.create_match_request(uuid[], text, text, int, int, boolean, boolean) to authenticated;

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
  insert into public.matches (request_id, mode, difficulty, mistake_limit, time_limit_min, givens, empty_cells, starts_at, interactive, chaos)
    values (rid, r.mode, r.difficulty, r.mistake_limit, case when r.mode = 'versus' then 60 else r.time_limit_min end,
            t.givens, 81 - pz.givens_count, now() + interval '3 seconds', r.interactive, r.chaos)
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

-- A rematch keeps the Interactive and Chaos settings.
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
  rid := public.create_match_request(others, m.mode, m.difficulty, m.mistake_limit,
    case when m.mode = 'coop' then m.time_limit_min end, m.interactive, m.chaos);
  perform private.notify('match:' || m.id, 'rematch_offer', jsonb_build_object('request_id', rid, 'from', uid));
  return rid;
end $$;

-- Has this player filled every empty cell of a unit on their own board?
-- kind: 'row', 'col' or 'box'; idx 0-8.
create or replace function private.unit_done(mid uuid, uid uuid, givens text, kind text, idx int)
returns boolean language sql stable security definer set search_path = public, private as $$
  select not exists (
    select 1 from generate_series(0, 80) i
    where case kind when 'row' then i / 9 when 'col' then i % 9 else (i / 27) * 3 + (i % 9) / 3 end = idx
      and substr(givens, i + 1, 1) = '0'
      and not exists (select 1 from public.match_moves mv
                      where mv.match_id = mid and mv.user_id = uid and mv.cell = i and mv.correct));
$$;
revoke execute on function private.unit_done(uuid, uuid, text, text, int) from public, anon, authenticated;

-- Quick correct moves in a row: each within this many ms of the last keeps the streak.
create or replace function private.streak_gap_ms() returns int language sql immutable set search_path = '' as $$ select 12000 $$;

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
  units jsonb := '[]';
  earned text;
  b int := (cell / 27) * 3 + (cell % 9) / 3;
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
      mistakes = mistakes + case when ok then 0 else 1 end,
      streak = case when not ok then 0
                    when last_correct_ms is not null and ms - last_correct_ms <= private.streak_gap_ms() then streak + 1
                    else 1 end,
      last_correct_ms = case when ok then ms else last_correct_ms end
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

  -- Versus: only progress goes to the others, never digits. Interactive matches
  -- also say which box the move was in, and the mover's streak.
  perform private.notify('match:' || m.id, 'progress',
    jsonb_build_object('user_id', uid, 'correct_cells', me.correct_cells, 'mistakes', me.mistakes)
    || case when m.interactive then jsonb_build_object('box', b, 'streak', me.streak) else '{}'::jsonb end);

  if ok and m.interactive and me.correct_cells < m.empty_cells then
    if private.unit_done(m.id, uid, m.givens, 'row', cell / 9) then units := units || jsonb_build_object('kind', 'row', 'n', cell / 9 + 1); end if;
    if private.unit_done(m.id, uid, m.givens, 'col', cell % 9) then units := units || jsonb_build_object('kind', 'col', 'n', cell % 9 + 1); end if;
    if private.unit_done(m.id, uid, m.givens, 'box', b) then
      units := units || jsonb_build_object('kind', 'box', 'n', b + 1);
      -- Chaos: a finished box earns a power-up (hold up to three).
      if m.chaos and cardinality(me.powerups) < 3 then
        earned := (array['fog', 'peek'])[1 + floor(random() * 2)::int];
        update public.match_players set powerups = powerups || earned
          where match_players.match_id = m.id and user_id = uid returning * into me;
        perform private.notify('match:' || m.id, 'powerup_earned', jsonb_build_object('user_id', uid, 'count', cardinality(me.powerups)));
      end if;
    end if;
    if jsonb_array_length(units) > 0 then
      perform private.notify('match:' || m.id, 'milestone', jsonb_build_object('user_id', uid, 'units', units));
    end if;
  end if;

  if me.correct_cells >= m.empty_cells then
    update public.match_players set finished_ms = ms where match_players.match_id = m.id and user_id = uid;
    perform private.end_match(m.id, 'win', uid);
  elsif me.mistakes >= m.mistake_limit then
    -- Out of strikes: this player is out; the rest play on.
    update public.match_players set outcome = 'lost' where match_players.match_id = m.id and user_id = uid;
    perform private.notify('match:' || m.id, 'player_out', jsonb_build_object('user_id', uid, 'reason', 'mistakes'));
    perform private.versus_settle(m.id, 'mistakes');
  end if;
  return jsonb_build_object('correct', ok, 'mistakes', me.mistakes, 'finished', me.correct_cells >= m.empty_cells, 'server_ms', ms,
    'units', units, 'earned', earned, 'powerups', to_jsonb(me.powerups));
end $$;

-- Chaos: spend a power-up.
create or replace function public.use_powerup(match_id uuid, kind text)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  uid uuid := private.me();
  m public.matches;
  me public.match_players;
  pos int;
  peek jsonb;
begin
  select * into me from public.match_players p where p.match_id = use_powerup.match_id and p.user_id = uid for update;
  if not found then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = use_powerup.match_id;
  if not m.chaos then raise exception 'not_chaos'; end if;
  if m.status <> 'playing' then raise exception 'match_not_playing'; end if;
  if now() < m.starts_at then raise exception 'match_not_started'; end if;
  if me.outcome is not null then raise exception 'player_done'; end if;
  pos := array_position(me.powerups, kind);
  if pos is null then raise exception 'no_powerup'; end if;
  update public.match_players set powerups = powerups[:pos - 1] || powerups[pos + 1:]
    where match_players.match_id = m.id and user_id = uid returning * into me;
  if kind = 'fog' then
    perform private.notify('match:' || m.id, 'fog', jsonb_build_object('from', uid, 'ms', 10000));
    return jsonb_build_object('kind', kind, 'powerups', to_jsonb(me.powerups));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'correct_cells', p.correct_cells)), '[]') into peek
    from public.match_players p where p.match_id = m.id and p.user_id <> uid and p.outcome is null;
  perform private.notify('match:' || m.id, 'peeked', jsonb_build_object('from', uid));
  return jsonb_build_object('kind', kind, 'powerups', to_jsonb(me.powerups), 'peek', peek);
end $$;
revoke execute on function public.use_powerup(uuid, text) from public, anon;
grant execute on function public.use_powerup(uuid, text) to authenticated;

-- match_state: each player's streak and power-up count; your own power-ups by name.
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
        'outcome', p.outcome, 'pauses_used', p.pauses_used, 'last_seq', p.last_seq,
        'streak', p.streak, 'powerup_count', cardinality(p.powerups),
        'powerups', case when p.user_id = uid then to_jsonb(p.powerups) else '[]'::jsonb end) order by p.colour)
      from public.match_players p join public.profiles pr on pr.id = p.user_id where p.match_id = m.id),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', mv.user_id, 'seq', mv.seq, 'cell', mv.cell, 'digit', mv.digit, 'correct', mv.correct) order by mv.id), '[]')
      from public.match_moves mv
      where mv.match_id = m.id and (m.mode = 'coop' or mv.user_id = uid)),
    -- The solution only after the match is over.
    'solution', case when m.status = 'finished' then (select solution from private.match_solutions s where s.match_id = m.id) end
  );
end $$;
