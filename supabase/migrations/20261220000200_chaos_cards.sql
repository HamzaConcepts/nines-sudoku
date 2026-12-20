-- v1.3: Chaos rebuilt around a charge meter and cards.
--   Correct digit +1, a quick streak (every 3rd correct move, each within 8 s) +1,
--   each finished row, column or box +2, a mistake -2. The meter holds 9.
--   A full meter deals an offer of two cards; the player keeps one (pick_card).
--   A hand holds 2. With a full hand the meter waits at 9.
--   Cards: ink, frost, fog (attacks, aimed at a rival), lantern, spyglass (boosts),
--   mirror (defence: bounces the next ink or frost back at its sender).
-- Every attack is a row in match_effects with lands_at / ends_at, so clients
-- redraw from state; broadcasts ('chaos') carry the same public snapshot.
-- Chaos no longer turns on the Interactive cues, and the old fog/peek is gone.

drop function if exists public.use_powerup(uuid, text);
alter table public.match_players drop column if exists powerups;
alter table public.match_players
  add column charge int not null default 0,
  add column hand text[] not null default '{}',
  add column offer text[] not null default '{}',
  add column mirror_until timestamptz;
-- Players can read each other's rows, so keep cards and charge out of the readable columns.
revoke select on public.match_players from anon, authenticated;
grant select (match_id, user_id, colour, correct_cells, mistakes, pauses_used, last_seq, last_seen, finished_ms, outcome, streak, last_correct_ms)
  on public.match_players to authenticated;

create table public.match_effects (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches(id) on delete cascade,
  kind text not null check (kind in ('ink', 'frost', 'fog')),
  from_id uuid not null,
  target_id uuid not null,
  box int,
  created_at timestamptz not null default now(),
  lands_at timestamptz not null,
  ends_at timestamptz not null,
  reflected boolean not null default false
);
create index match_effects_match on public.match_effects (match_id);
alter table public.match_effects enable row level security;
revoke all on public.match_effects from anon, authenticated;

create or replace function private.card_ms(kind text) returns int language sql immutable set search_path = '' as $$
  select case kind when 'ink' then 12000 when 'frost' then 6000 when 'fog' then 10000 else 0 end;
$$;
-- How long an attack is in the air before it lands (the target's warning).
create or replace function private.flight_ms() returns int language sql immutable set search_path = '' as $$ select 1500 $$;

-- What everyone may know: active effects, each player's card count and Mirror.
create or replace function private.chaos_public(mid uuid) returns jsonb
language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object(
    'now', now(),
    'effects', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'from', e.from_id, 'target', e.target_id, 'box', e.box,
        'created_at', e.created_at, 'lands_at', e.lands_at, 'ends_at', e.ends_at, 'reflected', e.reflected) order by e.id), '[]')
      from public.match_effects e where e.match_id = mid and e.ends_at > now() - interval '2 seconds'),
    'players', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', p.user_id, 'cards', cardinality(p.hand), 'mirror_until', case when p.mirror_until > now() then p.mirror_until end)), '[]')
      from public.match_players p where p.match_id = mid));
$$;
revoke execute on function private.chaos_public(uuid) from public, anon, authenticated;

create or replace function private.chaos_send(mid uuid, what jsonb) returns void
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.notify('match:' || mid, 'chaos', private.chaos_public(mid) || jsonb_build_object('event', what));
end $$;
revoke execute on function private.chaos_send(uuid, jsonb) from public, anon, authenticated;

-- Two different cards, weighted by place: last place draws attacks more often,
-- the leader draws boosts and Mirror more often.
create or replace function private.draw_offer(mid uuid, uid uuid) returns text[]
language plpgsql volatile security definer set search_path = public, private as $$
declare mine int; ahead int; behind int;
begin
  select correct_cells into mine from public.match_players where match_id = mid and user_id = uid;
  select count(*) filter (where correct_cells > mine), count(*) filter (where correct_cells < mine) into ahead, behind
    from public.match_players where match_id = mid and user_id <> uid and outcome is null;
  return array(
    select k from (values ('ink', true), ('frost', true), ('fog', true), ('lantern', false), ('spyglass', false), ('mirror', false)) c(k, attack)
    order by -ln(1 - random()) / (case
      when behind = 0 and ahead > 0 and attack then 2.0
      when ahead = 0 and behind > 0 and not attack then 1.5
      else 1.0 end)
    limit 2);
end $$;
revoke execute on function private.draw_offer(uuid, uuid) from public, anon, authenticated;

-- Adds charge (may be negative) and deals an offer when the meter is full and there is room.
create or replace function private.add_charge(mid uuid, uid uuid, delta int) returns public.match_players
language plpgsql security definer set search_path = public, private as $$
declare me public.match_players;
begin
  update public.match_players set charge = least(9, greatest(0, charge + delta))
    where match_id = mid and user_id = uid returning * into me;
  if me.charge >= 9 and cardinality(me.offer) = 0 and cardinality(me.hand) < 2 then
    update public.match_players set charge = 0, offer = private.draw_offer(mid, uid)
      where match_id = mid and user_id = uid returning * into me;
  end if;
  return me;
end $$;
revoke execute on function private.add_charge(uuid, uuid, int) from public, anon, authenticated;

create or replace function private.chaos_self(me public.match_players) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('charge', me.charge, 'hand', to_jsonb(me.hand), 'offer', to_jsonb(me.offer),
    'mirror_until', case when me.mirror_until > now() then me.mirror_until end);
$$;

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
  -- Both are versus settings. Chaos has its own cues, so it never has Interactive's.
  chaos := mode = 'versus' and coalesce(chaos, false);
  interactive := mode = 'versus' and coalesce(interactive, false) and not chaos;
  if private.in_live_match(uid) then raise exception 'finish_your_match'; end if;
  foreach f in array friend_ids loop
    if not public.are_friends(uid, f) then raise exception 'not_friends'; end if;
  end loop;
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
  delta int;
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
                    when last_correct_ms is not null
                     and ms - last_correct_ms <= case when m.chaos then 8000 else private.streak_gap_ms() end then streak + 1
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

  perform private.notify('match:' || m.id, 'progress',
    jsonb_build_object('user_id', uid, 'correct_cells', me.correct_cells, 'mistakes', me.mistakes)
    || case when m.interactive then jsonb_build_object('box', b, 'streak', me.streak) else '{}'::jsonb end);

  if ok and (m.interactive or m.chaos) and me.correct_cells < m.empty_cells then
    if private.unit_done(m.id, uid, m.givens, 'row', cell / 9) then units := units || jsonb_build_object('kind', 'row', 'n', cell / 9 + 1); end if;
    if private.unit_done(m.id, uid, m.givens, 'col', cell % 9) then units := units || jsonb_build_object('kind', 'col', 'n', cell % 9 + 1); end if;
    if private.unit_done(m.id, uid, m.givens, 'box', b) then units := units || jsonb_build_object('kind', 'box', 'n', b + 1); end if;
    if m.interactive and jsonb_array_length(units) > 0 then
      perform private.notify('match:' || m.id, 'milestone', jsonb_build_object('user_id', uid, 'units', units));
    end if;
  end if;

  if m.chaos and me.correct_cells < m.empty_cells then
    delta := case when ok then 1 + case when me.streak > 0 and me.streak % 3 = 0 then 1 else 0 end + 2 * jsonb_array_length(units) else -2 end;
    me := private.add_charge(m.id, uid, delta);
    if cardinality(me.offer) > 0 and delta > 0 then perform private.chaos_send(m.id, jsonb_build_object('type', 'drew', 'user_id', uid)); end if;
  end if;

  if me.correct_cells >= m.empty_cells then
    update public.match_players set finished_ms = ms where match_players.match_id = m.id and user_id = uid;
    perform private.end_match(m.id, 'win', uid);
  elsif me.mistakes >= m.mistake_limit then
    update public.match_players set outcome = 'lost' where match_players.match_id = m.id and user_id = uid;
    perform private.notify('match:' || m.id, 'player_out', jsonb_build_object('user_id', uid, 'reason', 'mistakes'));
    perform private.versus_settle(m.id, 'mistakes');
  end if;
  return jsonb_build_object('correct', ok, 'mistakes', me.mistakes, 'finished', me.correct_cells >= m.empty_cells, 'server_ms', ms,
    'units', units, 'streak', me.streak)
    || case when m.chaos then jsonb_build_object('chaos', private.chaos_self(me)) else '{}'::jsonb end;
end $$;

-- Checks shared by the card RPCs. Returns the caller's row, locked.
create or replace function private.chaos_player(mid uuid) returns public.match_players
language plpgsql security definer set search_path = public, private as $$
declare uid uuid := private.me(); m public.matches; me public.match_players;
begin
  select * into me from public.match_players p where p.match_id = mid and p.user_id = uid for update;
  if not found then raise exception 'not_in_match'; end if;
  select * into m from public.matches where id = mid;
  if not m.chaos then raise exception 'not_chaos'; end if;
  if m.status <> 'playing' then raise exception 'match_not_playing'; end if;
  if now() < m.starts_at then raise exception 'match_not_started'; end if;
  if m.paused_at is not null then raise exception 'match_paused'; end if;
  if me.outcome is not null then raise exception 'player_done'; end if;
  return me;
end $$;
revoke execute on function private.chaos_player(uuid) from public, anon, authenticated;

-- Keep one of the two offered cards (0 or 1).
create or replace function public.pick_card(match_id uuid, pick int)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare me public.match_players := private.chaos_player(pick_card.match_id);
begin
  if cardinality(me.offer) = 0 then raise exception 'no_offer'; end if;
  if pick not in (0, 1) then raise exception 'pick_invalid'; end if;
  if cardinality(me.hand) >= 2 then raise exception 'hand_full'; end if;
  update public.match_players set hand = hand || offer[pick + 1], offer = '{}'
    where match_players.match_id = pick_card.match_id and user_id = me.user_id returning * into me;
  me := private.add_charge(me.match_id, me.user_id, 0);
  perform private.chaos_send(me.match_id, jsonb_build_object('type', 'kept', 'user_id', me.user_id));
  return private.chaos_self(me);
end $$;
revoke execute on function public.pick_card(uuid, int) from public, anon;
grant execute on function public.pick_card(uuid, int) to authenticated;

-- Play the card in hand slot 0 or 1. Attacks need a target when more than one rival is left.
create or replace function public.play_card(match_id uuid, slot int, target uuid default null)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  me public.match_players := private.chaos_player(play_card.match_id);
  mid uuid := play_card.match_id;
  card text;
  them public.match_players;
  eid bigint;
  tbox int;
  peek jsonb;
  bounced int := 0;
begin
  if slot not in (0, 1) or slot >= cardinality(me.hand) then raise exception 'no_card'; end if;
  card := me.hand[slot + 1];
  if card in ('ink', 'frost', 'fog') then
    if target is null and (select count(*) from public.match_players p where p.match_id = mid and p.user_id <> me.user_id and p.outcome is null) = 1 then
      select p.user_id into target from public.match_players p where p.match_id = mid and p.user_id <> me.user_id and p.outcome is null;
    end if;
    select * into them from public.match_players p where p.match_id = mid and p.user_id = target and p.user_id <> me.user_id and p.outcome is null for update;
    if not found then raise exception 'target_invalid'; end if;
  end if;
  update public.match_players set hand = hand[:slot] || hand[slot + 2:]
    where match_players.match_id = mid and user_id = me.user_id returning * into me;

  if card in ('ink', 'frost', 'fog') then
    -- Ink lands on the box the target last filled.
    select (mv.cell / 27) * 3 + (mv.cell % 9) / 3 into tbox from public.match_moves mv
      where mv.match_id = mid and mv.user_id = them.user_id and mv.correct order by mv.id desc limit 1;
    if them.mirror_until > now() and card <> 'fog' then
      -- Their Mirror is up: it breaks and the card comes back at you.
      update public.match_players set mirror_until = null where match_players.match_id = mid and user_id = them.user_id;
      select (mv.cell / 27) * 3 + (mv.cell % 9) / 3 into tbox from public.match_moves mv
        where mv.match_id = mid and mv.user_id = me.user_id and mv.correct order by mv.id desc limit 1;
      insert into public.match_effects (match_id, kind, from_id, target_id, box, lands_at, ends_at, reflected)
        values (mid, card, them.user_id, me.user_id, coalesce(tbox, 4), now() + interval '1 second',
                now() + interval '1 second' + private.card_ms(card) * interval '1 millisecond', true)
        returning id into eid;
      bounced := 1;
      perform private.chaos_send(mid, jsonb_build_object('type', 'bounced', 'effect', eid, 'by', them.user_id));
    else
      insert into public.match_effects (match_id, kind, from_id, target_id, box, lands_at, ends_at)
        values (mid, card, me.user_id, them.user_id, coalesce(tbox, 4), now() + private.flight_ms() * interval '1 millisecond',
                now() + (private.flight_ms() + private.card_ms(card)) * interval '1 millisecond')
        returning id into eid;
      perform private.chaos_send(mid, jsonb_build_object('type', 'thrown', 'effect', eid));
    end if;
  elsif card = 'mirror' then
    -- Anything already in the air at you (but Fog) turns around.
    with turned as (
      update public.match_effects e set from_id = e.target_id, target_id = e.from_id, reflected = true,
          lands_at = now() + interval '600 milliseconds', ends_at = now() + interval '600 milliseconds' + private.card_ms(e.kind) * interval '1 millisecond',
          box = coalesce((select (mv.cell / 27) * 3 + (mv.cell % 9) / 3 from public.match_moves mv
                          where mv.match_id = mid and mv.user_id = e.from_id and mv.correct order by mv.id desc limit 1), 4)
        where e.match_id = mid and e.target_id = me.user_id and e.kind <> 'fog' and not e.reflected and e.lands_at > now()
        returning 1)
    select count(*) into bounced from turned;
    update public.match_players set mirror_until = case when bounced > 0 then null else now() + interval '45 seconds' end
      where match_players.match_id = mid and user_id = me.user_id returning * into me;
    perform private.chaos_send(mid, jsonb_build_object('type', case when bounced > 0 then 'bounced' else 'mirror' end, 'user_id', me.user_id));
  elsif card = 'spyglass' then
    select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'left', mt.empty_cells - p.correct_cells)), '[]') into peek
      from public.match_players p join public.matches mt on mt.id = p.match_id
      where p.match_id = mid and p.user_id <> me.user_id and p.outcome is null;
    perform private.chaos_send(mid, jsonb_build_object('type', 'spied', 'user_id', me.user_id,
      'left', (select mt.empty_cells - me.correct_cells from public.matches mt where mt.id = mid)));
  end if;
  -- lantern: shows candidates from your own board, so the app needs nothing from the server.
  me := private.add_charge(mid, me.user_id, 0);
  return private.chaos_self(me) || jsonb_build_object('card', card, 'effect', eid, 'bounced', bounced)
    || case when peek is not null then jsonb_build_object('peek', peek) else '{}'::jsonb end;
end $$;
revoke execute on function public.play_card(uuid, int, uuid) from public, anon;
grant execute on function public.play_card(uuid, int, uuid) to authenticated;

-- The target fights an effect: 'wipe' clears Ink, 'chip' takes n * 0.5 s off Frost.
create or replace function public.fight_effect(match_id uuid, effect_id bigint, action text, n int default 1)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare me public.match_players := private.chaos_player(fight_effect.match_id); e public.match_effects;
begin
  select * into e from public.match_effects x where x.id = effect_id and x.match_id = fight_effect.match_id and x.target_id = me.user_id for update;
  if not found then raise exception 'no_effect'; end if;
  if e.ends_at <= now() then return jsonb_build_object('ends_at', e.ends_at); end if;
  if action = 'wipe' and e.kind = 'ink' then
    update public.match_effects set ends_at = greatest(now(), lands_at) where id = e.id returning * into e;
  elsif action = 'chip' and e.kind = 'frost' then
    update public.match_effects set ends_at = greatest(now(), ends_at - least(greatest(n, 0), 8) * interval '500 milliseconds') where id = e.id returning * into e;
  else
    raise exception 'action_invalid';
  end if;
  perform private.chaos_send(e.match_id, jsonb_build_object('type', action, 'effect', e.id));
  return jsonb_build_object('ends_at', e.ends_at);
end $$;
revoke execute on function public.fight_effect(uuid, bigint, text, int) from public, anon;
grant execute on function public.fight_effect(uuid, bigint, text, int) to authenticated;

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
        'streak', p.streak) order by p.colour)
      from public.match_players p join public.profiles pr on pr.id = p.user_id where p.match_id = m.id),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', mv.user_id, 'seq', mv.seq, 'cell', mv.cell, 'digit', mv.digit, 'correct', mv.correct) order by mv.id), '[]')
      from public.match_moves mv
      where mv.match_id = m.id and (m.mode = 'coop' or mv.user_id = uid)),
    'solution', case when m.status = 'finished' then (select solution from private.match_solutions s where s.match_id = m.id) end
  ) || case when m.chaos then jsonb_build_object(
    'chaos', private.chaos_public(m.id) || jsonb_build_object('me',
      (select private.chaos_self(p) from public.match_players p where p.match_id = m.id and p.user_id = uid)))
  else '{}'::jsonb end;
end $$;
