-- Plays through friends, a versus match and a co-op match as different users,
-- checking the rules and the row-level security. Run with scripts/test-db.sh.
\set ON_ERROR_STOP 1
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333');

create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect_error(q text, code text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'expected error % from %', code, q;
exception when others then
  if sqlerrm <> code then raise exception 'expected %, got % from %', code, sqlerrm, q; end if;
end $$;

-- Usernames
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.claim_username('Hamza_K', 1);
select pg_temp.expect_error($$select public.claim_username('ab')$$, 'username_invalid');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.expect_error($$select public.claim_username('hamza_k')$$, 'username_taken');
select pg_temp.expect_error($$select public.claim_username('admin')$$, 'username_taken');
select public.claim_username('sara', 2);
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.claim_username('omar', 3);
do $$ begin assert public.username_available('newname'); assert not public.username_available('sara'); end $$;

-- Tables are not writable directly.
select pg_temp.expect_error($$update public.profiles set username = 'x' where true$$, 'permission denied for table profiles');

-- Friends
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.send_friend_request('sara');
select public.send_friend_request('omar');
select pg_temp.expect_error($$select public.send_friend_request('nobody')$$, 'player_not_found');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.respond_friend_request((select id from public.friend_requests where to_id = auth.uid()), true);
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
-- Adding back someone who asked you accepts.
select public.send_friend_request('hamza_k');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
do $$ begin assert (select count(*) from public.my_friends()) = 2, 'two friends'; end $$;
select pg_temp.expect_error($$select public.create_match_request(array[]::uuid[], 'versus', 'easy', 3)$$, 'needs_1_to_4_friends');

-- Versus match
select public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'easy', 3);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
create temp table t_ids (k text primary key, v uuid);
grant all on t_ids to authenticated;
insert into t_ids select 'v', public.respond_match_request((select request_id from public.match_invitees where user_id = auth.uid()), true);
do $$ declare mid uuid := (select v from t_ids where k = 'v'); begin
  assert mid is not null, 'match started';
  assert (select count(*) from public.match_players where match_id = mid) = 2;
end $$;

-- Moves before the countdown ends are rejected.
select pg_temp.expect_error($$select public.submit_move((select v from t_ids where k='v'), 1, (select position('0' in givens) - 1 from public.matches where id = (select v from t_ids where k='v')), 1)$$, 'match_not_started');
reset role;
update public.matches set starts_at = now() - interval '1 minute';
-- Give the test a peek at the solution (as the database owner).
create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;

-- Player 2 plays one wrong and one right move.
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$
declare mid uuid := (select v from t_ids where k = 'v'); g text; s text; c int; r jsonb;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  c := position('0' in g) - 1;
  r := public.submit_move(mid, 1, c, (substr(s, c + 1, 1)::int % 9) + 1);
  assert not (r->>'correct')::boolean, 'wrong digit is wrong';
  r := public.submit_move(mid, 2, c, substr(s, c + 1, 1)::int);
  assert (r->>'correct')::boolean, 'right digit is right';
  assert (r->>'mistakes')::int = 1;
  r := public.submit_move(mid, 3, c, substr(s, c + 1, 1)::int);
  assert (r->>'locked')::boolean, 'correct cell is locked';
  begin perform public.submit_move(mid, 9, c, 1); raise exception 'no'; exception when others then assert sqlerrm = 'seq_out_of_order', sqlerrm; end;
  assert (public.match_state(mid)->>'solution') is null, 'no solution during play';
end $$;

-- Player 1 cannot read player 2's moves, but sees their progress.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
do $$ declare mid uuid := (select v from t_ids where k = 'v'); begin
  assert (select count(*) from public.match_moves where match_id = mid) = 0, 'opponent moves hidden';
  assert jsonb_array_length(public.match_state(mid)->'moves') = 0, 'opponent moves hidden in state';
  assert (select correct_cells from public.match_players where match_id = mid and user_id <> auth.uid()) = 1;
end $$;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin assert (select count(*) from public.matches) = 0, 'outsiders see nothing'; end $$;

-- Player 1 solves the whole board and wins.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
do $$
declare mid uuid := (select v from t_ids where k = 'v'); g text; s text; c int; seq int := 0; r jsonb;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' then
      seq := seq + 1;
      -- Same transaction means the same now(); age the moves so the 20-per-second limit does not trip.
      reset role; update public.match_moves set created_at = now() - interval '2 seconds';
      perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
      r := public.submit_move(mid, seq, c, substr(s, c + 1, 1)::int);
    end if;
  end loop;
  assert (r->>'finished')::boolean, 'finished';
  assert (select winner_id from public.matches where id = mid) = auth.uid(), 'winner recorded';
  assert (select outcome from public.match_players where match_id = mid and user_id = auth.uid()) = 'won';
  assert (public.match_state(mid)->>'solution') is not null, 'solution after the end';
  assert (public.player_stats()->'head_to_head'->0->>'wins')::int = 1, 'head to head';
end $$;

-- Co-op match with three players.
select public.create_match_request(array['22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333']::uuid[], 'coop', 'medium', 3, 20);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$ begin assert public.respond_match_request((select request_id from public.match_invitees i join public.match_requests r on r.id = i.request_id where user_id = auth.uid() and r.status = 'open'), true) is null, 'waits for omar'; end $$;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
insert into t_ids select 'c', public.respond_match_request((select request_id from public.match_invitees i join public.match_requests r on r.id = i.request_id where user_id = auth.uid() and r.status = 'open'), true);
reset role;
update public.matches set starts_at = now() - interval '1 minute';
drop table t_sol; create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$
declare mid uuid := (select v from t_ids where k = 'c'); g text; s text; c int; r jsonb;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  c := position('0' in g) - 1;
  r := public.submit_move(mid, 1, c, substr(s, c + 1, 1)::int);
  assert (r->>'correct')::boolean;
  perform public.pause_match(mid);
  begin perform public.submit_move(mid, 2, c + 1, 1); raise exception 'no'; exception when others then assert sqlerrm = 'match_paused', sqlerrm; end;
  perform public.resume_match(mid);
end $$;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
do $$
declare mid uuid := (select v from t_ids where k = 'c'); g text; c int; r jsonb;
begin
  select givens into g from public.matches where id = mid;
  c := position('0' in g) - 1;
  -- sara placed here first.
  r := public.submit_move(mid, 1, c, 5);
  assert (r->>'locked')::boolean and r->>'by' = 'sara', r::text;
  assert (select count(*) from public.match_moves where match_id = mid) = 1, 'co-op players see all moves';
  -- Realtime rules: can listen on the match, can send cursors in co-op.
  perform set_config('realtime.topic', 'match:' || mid, false);
  assert (select count(*) from realtime.messages) > 0, 'receives match broadcasts';
  perform set_config('realtime.topic', 'match:' || mid || ':chat', false);
  insert into realtime.messages (topic, extension, event, payload, private) values ('match:' || mid || ':chat', 'broadcast', 'cursor', '{}', true);
  perform set_config('realtime.topic', 'user:11111111-1111-1111-1111-111111111111', false);
  assert (select count(*) from realtime.messages) = 0, 'cannot read another user channel';
  -- Three mistakes end the game for the team.
  r := public.submit_move(mid, 2, c + 0, 5);
end $$;
reset role;
update public.match_moves set created_at = now() - interval '5 seconds';
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
do $$
declare mid uuid := (select v from t_ids where k = 'c'); g text; s text; c int; r jsonb; n int := 2;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' and not exists (select 1 from public.match_moves where match_id = mid and cell = c) then
      n := n + 1;
      r := public.submit_move(mid, n, c, (substr(s, c + 1, 1)::int % 9) + 1);
      exit when (select status from public.matches where id = mid) = 'finished';
    end if;
  end loop;
  assert (select result from public.matches where id = mid) = 'mistakes', 'team lost on mistakes';
  assert (select team_mistakes from public.matches where id = mid) = 3;
end $$;

-- Nobody can send on a match's own topic (only the server does).
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.expect_error($$insert into realtime.messages (topic, extension, event, payload, private) select 'match:' || (select v from t_ids where k='v'), 'broadcast', 'cursor', '{}', true from (select set_config('realtime.topic', 'match:' || (select v from t_ids where k='v'), false)) x$$,
  'new row violates row-level security policy for table "messages"');
-- ...but may send reactions on the match's chat topic.
select set_config('realtime.topic', 'match:' || (select v from t_ids where k='v') || ':chat', false);
insert into realtime.messages (topic, extension, event, payload, private) select 'match:' || (select v from t_ids where k='v') || ':chat', 'broadcast', 'react', '{}', true;
-- A malformed topic is simply refused, never an error.
select set_config('realtime.topic', 'match:not-a-uuid', false);
do $$ begin assert (select count(*) from realtime.messages) = 0; end $$;

-- Expired requests and absent players are swept.
reset role;
select public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'hard', 1) from (select pg_temp.as_user('11111111-1111-1111-1111-111111111111')) x;
reset role;
update public.match_requests set expires_at = now() - interval '1 second' where status = 'open';
select private.sweep_requests();
do $$ begin assert not exists (select 1 from public.match_requests where status = 'open'), 'expired'; end $$;

-- are_friends only answers about the caller's own friendships.
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin
  assert not public.are_friends('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'), 'no peeking';
  assert public.are_friends('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111');
end $$;

-- Heartbeat, pause bookkeeping and state for the other RPCs.
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.heartbeat((select v from t_ids where k = 'v'));
do $$ begin assert jsonb_array_length(public.match_state((select v from t_ids where k = 'v'))->'players') = 2; end $$;

-- A co-op player who goes quiet is never taken out of the game.
reset role;
select public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'coop', 'easy', 3) from (select pg_temp.as_user('11111111-1111-1111-1111-111111111111')) x;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 'd', public.respond_match_request((select request_id from public.match_invitees i join public.match_requests r on r.id = i.request_id where user_id = auth.uid() and r.status = 'open'), true);
reset role;
update public.matches set starts_at = now() - interval '5 minutes' where id = (select v from t_ids where k = 'd');
update public.match_players set last_seen = now() - interval '2 minutes' where match_id = (select v from t_ids where k = 'd') and user_id = '22222222-2222-2222-2222-222222222222';
select private.sweep_matches();
do $$ begin
  assert (select outcome from public.match_players where match_id = (select v from t_ids where k = 'd') and user_id = '22222222-2222-2222-2222-222222222222') is null, 'no auto-kick in co-op';
  assert (select status from public.matches where id = (select v from t_ids where k = 'd')) = 'playing', 'host still playing';
end $$;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.heartbeat((select v from t_ids where k = 'd'));
reset role;
do $$ begin
  assert (select outcome from public.match_players where match_id = (select v from t_ids where k = 'd') and user_id = '22222222-2222-2222-2222-222222222222') is null, 'back in';
end $$;
-- Everyone away for a long time: the co-op game still stays open.
update public.match_players set last_seen = now() - interval '1 hour' where match_id = (select v from t_ids where k = 'd');
select private.sweep_matches();
do $$ begin
  assert (select status from public.matches where id = (select v from t_ids where k = 'd')) = 'playing', 'no auto-end when everyone is away';
  assert (select count(*) from public.match_players where match_id = (select v from t_ids where k = 'd') and outcome is not null) = 0;
end $$;
-- Busy check ignores a match you are not on any more (closed the tab).
do $$ begin assert not private.in_live_match('11111111-1111-1111-1111-111111111111'), 'away from the match: not busy'; end $$;
update public.match_players set last_seen = now() where match_id = (select v from t_ids where k = 'd');

-- Busy check: no new request while still playing ('d' is a live co-op match for 1 and 2).
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.expect_error($q$select public.create_match_request(array['33333333-3333-3333-3333-333333333333']::uuid[], 'versus', 'snack', 3)$q$, 'finish_your_match');
select public.forfeit_match((select v from t_ids where k = 'd'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.forfeit_match((select v from t_ids where k = 'd'));

-- Snack Size versus, resigned straight away: still a loss (not void), then a rematch both ways.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'snack', 3);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 's', public.respond_match_request((select request_id from public.match_invitees i join public.match_requests r on r.id = i.request_id where user_id = auth.uid() and r.status = 'open'), true);
do $$ declare m public.matches := (select m from public.matches m where id = (select v from t_ids where k = 's')); begin
  assert m.difficulty = 'snack' and m.empty_cells = 18, 'snack has 18 blanks';
  assert length(replace(m.givens, '0', '')) = 63;
end $$;
select public.resign_match((select v from t_ids where k = 's'));
reset role;
do $$ declare m public.matches := (select m from public.matches m where id = (select v from t_ids where k = 's')); begin
  assert m.status = 'finished' and m.result = 'resigned', 'resigned';
  assert m.winner_id = '11111111-1111-1111-1111-111111111111', 'other player wins';
  assert (select outcome from public.match_players where match_id = m.id and user_id = '22222222-2222-2222-2222-222222222222') = 'lost';
end $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'r1', public.rematch((select v from t_ids where k = 's'));
reset role;
do $$ begin assert exists (select 1 from realtime.messages where event = 'rematch_offer'), 'rematch offered on the match topic'; end $$;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 'r2', public.rematch((select v from t_ids where k = 's'));
reset role;
do $$ begin
  assert (select v from t_ids where k = 'r1') = (select v from t_ids where k = 'r2'), 'second rematch joins the first';
  assert (select status from public.match_requests where id = (select v from t_ids where k = 'r1')) = 'started';
end $$;

-- A host who leaves the lobby: the request is cancelled after 45 s without a heartbeat.
update public.matches set status = 'finished' where status = 'playing';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'h', public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'easy', 3);
select public.lobby_heartbeat((select v from t_ids where k = 'h'));
reset role;
select private.sweep_requests();
do $$ begin assert (select status from public.match_requests where id = (select v from t_ids where k = 'h')) = 'open'; end $$;
update public.match_requests set host_seen = now() - interval '1 minute' where id = (select v from t_ids where k = 'h');
select private.sweep_requests();
do $$ begin assert (select status from public.match_requests where id = (select v from t_ids where k = 'h')) = 'cancelled', 'host gone'; end $$;

-- Push: a subscribed player gets a queued push for a match request; others don't.
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.save_push_subscription('https://push.example/abc', 'p', 'a');
select pg_temp.expect_error($q$select public.push_config()$q$, 'permission denied for function push_config');
do $$ begin assert (select count(*) from public.push_subscriptions) = 0, 'subscriptions are not readable'; end $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'expert', 3);
reset role;
do $$ declare c net.calls := (select c from net.calls c order by id desc limit 1); begin
  assert c.body->>'user_id' = '22222222-2222-2222-2222-222222222222', 'push queued';
  assert c.body->>'body' like '% wants to play Versus, Galaxy Brain.', c.body->>'body';
  assert c.headers->>'x-push-secret' = (select value from private.app_config where key = 'push_secret');
  assert (select count(*) from net.calls) = 1, 'only subscribed players get pushes';
end $$;

-- Five players: four friends invited, one says no, the other three race the host.
reset role;
update public.matches set status = 'finished' where status = 'playing';
insert into auth.users (id) values
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select public.claim_username('lina', 4);
select public.send_friend_request('hamza_k');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.claim_username('yusuf', 5);
select public.send_friend_request('hamza_k');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select public.claim_username('zara', 6);
select public.send_friend_request('hamza_k');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.send_friend_request('lina');
select public.send_friend_request('yusuf');
select public.send_friend_request('zara');
select pg_temp.expect_error($q$select public.create_match_request(array['22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555','66666666-6666-6666-6666-666666666666']::uuid[], 'coop', 'easy', 3)$q$, 'needs_1_to_4_friends');
insert into t_ids select 'f', public.create_match_request(array['22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555']::uuid[], 'versus', 'easy', 3);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.respond_match_request((select v from t_ids where k = 'f'), false);
reset role;
do $$ begin assert (select status from public.match_requests where id = (select v from t_ids where k = 'f')) = 'open', 'one no does not close a versus request'; end $$;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.respond_match_request((select v from t_ids where k = 'f'), true);
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select public.respond_match_request((select v from t_ids where k = 'f'), true);
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
insert into t_ids select 'g', public.respond_match_request((select v from t_ids where k = 'f'), true);
reset role;
update public.matches set starts_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'g');
drop table t_sol; create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;
do $$ declare mid uuid := (select v from t_ids where k = 'g'); begin
  assert (select count(*) from public.match_players where match_id = mid) = 4, 'host and three friends';
  assert (select array_agg(colour order by colour) from public.match_players where match_id = mid) = array[1, 2, 3, 4];
end $$;

-- omar runs out of strikes: he is out, the match goes on.
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
do $$
declare mid uuid := (select v from t_ids where k = 'g'); g text; s text; c int; n int := 0;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' and n < 3 then
      n := n + 1;
      perform public.submit_move(mid, n, c, (substr(s, c + 1, 1)::int % 9) + 1);
    end if;
  end loop;
  assert (select outcome from public.match_players where match_id = mid and user_id = auth.uid()) = 'lost', 'omar is out';
  assert (select status from public.matches where id = mid) = 'playing', 'the others play on';
  assert (select count(*) from public.match_moves where match_id = mid and user_id <> auth.uid()) = 0, 'still no peeking';
  -- Leaving after going out changes nothing.
  perform public.forfeit_match(mid);
  assert (select outcome from public.match_players where match_id = mid and user_id = auth.uid()) = 'lost';
end $$;
-- lina resigns: two still in.
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select public.resign_match((select v from t_ids where k = 'g'));
reset role;
do $$ begin assert (select status from public.matches where id = (select v from t_ids where k = 'g')) = 'playing', 'two still in'; end $$;
-- yusuf goes quiet: the sweep leaves him in.
update public.match_players set last_seen = now() - interval '2 minutes'
  where match_id = (select v from t_ids where k = 'g') and user_id = '55555555-5555-5555-5555-555555555555';
select private.sweep_matches();
do $$ begin
  assert (select outcome from public.match_players where match_id = (select v from t_ids where k = 'g') and user_id = '55555555-5555-5555-5555-555555555555') is null, 'no auto-kick in versus';
  assert (select status from public.matches where id = (select v from t_ids where k = 'g')) = 'playing';
end $$;
-- yusuf leaves: hamza is the last one in and wins.
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.forfeit_match((select v from t_ids where k = 'g'));
reset role;
do $$ declare m public.matches := (select m from public.matches m where id = (select v from t_ids where k = 'g')); begin
  assert m.status = 'finished' and m.result = 'win', m.result;
  assert m.winner_id = '11111111-1111-1111-1111-111111111111', 'last one in wins';
  assert (select array_agg(outcome order by colour) from public.match_players where match_id = m.id) = array['won', 'lost', 'lost', 'left'];
end $$;
-- Not a duel: head to head ignores it.
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
do $$ begin assert jsonb_array_length(public.player_stats()->'head_to_head') = 0, 'no head to head from a race'; end $$;

-- Five-player race decided by the first full board, and a five-player co-op.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'k', public.create_match_request(array['22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','66666666-6666-6666-6666-666666666666']::uuid[], 'versus', 'snack', 1);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.respond_match_request((select v from t_ids where k = 'k'), true);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'l', public.start_now((select v from t_ids where k = 'k'));
reset role;
update public.matches set starts_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'l');
drop table t_sol; create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;
do $$ begin assert (select count(*) from public.match_players where match_id = (select v from t_ids where k = 'l')) = 2, 'host started early'; end $$;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$
declare mid uuid := (select v from t_ids where k = 'l'); g text; s text; c int; seq int := 0;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' then
      seq := seq + 1;
      reset role; update public.match_moves set created_at = now() - interval '2 seconds';
      perform pg_temp.as_user('22222222-2222-2222-2222-222222222222');
      perform public.submit_move(mid, seq, c, substr(s, c + 1, 1)::int);
    end if;
  end loop;
  assert (select winner_id from public.matches where id = mid) = auth.uid(), 'first full board wins';
end $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'q', public.create_match_request(array['22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','66666666-6666-6666-6666-666666666666']::uuid[], 'coop', 'easy', 5);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.respond_match_request((select v from t_ids where k = 'q'), true);
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.respond_match_request((select v from t_ids where k = 'q'), true);
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select public.respond_match_request((select v from t_ids where k = 'q'), true);
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
insert into t_ids select 'w', public.respond_match_request((select v from t_ids where k = 'q'), true);
reset role;
do $$ begin
  assert (select count(*) from public.match_players where match_id = (select v from t_ids where k = 'w')) = 5, 'five on one board';
  assert (select mode from public.matches where id = (select v from t_ids where k = 'w')) = 'coop';
end $$;

-- Interactive versus and Chaos.
reset role;
update public.matches set status = 'finished' where status = 'playing';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
-- Both are versus settings; co-op ignores them, and Chaos never has Interactive's cues.
insert into t_ids select 'xq', public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'coop', 'easy', 3, null, true, true);
do $$ begin assert (select not interactive and not chaos from public.match_requests where id = (select v from t_ids where k = 'xq')), 'co-op has no cues'; end $$;
insert into t_ids select 'i', public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'easy', 3, null, true, false);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 'im', public.respond_match_request((select v from t_ids where k = 'i'), true);
reset role;
update public.matches set starts_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'im');
drop table t_sol; create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$
declare mid uuid := (select v from t_ids where k = 'im'); g text; s text; c int; seq int := 0; r jsonb;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' and c / 27 = 0 and c % 9 < 3 then
      seq := seq + 1;
      r := public.submit_move(mid, seq, c, substr(s, c + 1, 1)::int);
    end if;
  end loop;
  assert r->'units' @> '[{"kind": "box", "n": 1}]', 'box 1 milestone: ' || r::text;
  assert not r ? 'chaos', 'no cards outside Chaos';
  reset role;
  assert exists (select 1 from realtime.messages where topic = 'match:' || mid and event = 'milestone'), 'milestone sent';
  assert (select payload ? 'box' and (payload->>'streak')::int = seq from realtime.messages where topic = 'match:' || mid and event = 'progress' order by id desc limit 1),
    'progress has box and streak';
  perform pg_temp.as_user('22222222-2222-2222-2222-222222222222');
  perform pg_temp.expect_error(format('select public.play_card(%L, 0)', mid), 'not_chaos');
  for c in 0..80 loop
    if substr(g, c + 1, 1) = '0' and not (c / 27 = 0 and c % 9 < 3) then
      seq := seq + 1;
      perform public.submit_move(mid, seq, c, 1 + substr(s, c + 1, 1)::int % 9);
      exit;
    end if;
  end loop;
  assert (select streak from public.match_players where match_id = mid and user_id = auth.uid()) = 0, 'wrong move ends streak';
  perform public.resign_match(mid);
end $$;

-- Chaos: a three-player race.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'x', public.create_match_request(array['22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333']::uuid[], 'versus', 'easy', 3, null, true, true);
do $$ begin assert (select chaos and not interactive from public.match_requests where id = (select v from t_ids where k = 'x')), 'chaos has its own cues'; end $$;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.respond_match_request((select v from t_ids where k = 'x'), true);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 'xm', public.respond_match_request((select v from t_ids where k = 'x'), true);
reset role;
update public.matches set starts_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'xm');
drop table t_sol; create temp table t_sol as select match_id, solution from private.match_solutions;
grant select on t_sol to authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
do $$
declare mid uuid := (select v from t_ids where k = 'xm'); g text; s text; c int; seq int := 0; r jsonb; cells int[]; ink bigint; frost bigint;
  hamza uuid := '11111111-1111-1111-1111-111111111111'; sara uuid := '22222222-2222-2222-2222-222222222222'; omar uuid := '33333333-3333-3333-3333-333333333333';
begin
  select givens into g from public.matches where id = mid;
  select solution into s from t_sol where match_id = mid;
  cells := array(select x from generate_series(0, 80) x where substr(g, x + 1, 1) = '0');
  assert (public.match_state(mid)->'chaos'->'me'->>'charge')::int = 0;
  -- Each correct digit charges the meter; the third quick one in a row adds a bonus.
  r := public.submit_move(mid, 1, cells[1], substr(s, cells[1] + 1, 1)::int);
  assert (r->'chaos'->>'charge')::int >= 1, 'charged: ' || r::text;
  r := public.submit_move(mid, 2, cells[2], substr(s, cells[2] + 1, 1)::int);
  r := public.submit_move(mid, 3, cells[3], substr(s, cells[3] + 1, 1)::int);
  assert (r->'chaos'->>'charge')::int >= 4, 'streak bonus: ' || r::text;
  -- A mistake costs two.
  seq := 4;
  perform public.submit_move(mid, seq, cells[4], 1 + substr(s, cells[4] + 1, 1)::int % 9);
  assert (public.match_state(mid)->'chaos'->'me'->>'charge')::int = (r->'chaos'->>'charge')::int - 2, 'mistake costs 2';
  -- A full meter deals two different cards.
  reset role;
  update public.match_players set charge = 8 where match_id = mid and user_id = sara;
  perform pg_temp.as_user(sara::text);
  seq := 5;
  r := public.submit_move(mid, seq, cells[5], substr(s, cells[5] + 1, 1)::int);
  assert jsonb_array_length(r->'chaos'->'offer') = 2 and r->'chaos'->'offer'->>0 <> r->'chaos'->'offer'->>1, 'offer: ' || r::text;
  assert (r->'chaos'->>'charge')::int = 0, 'meter empties into the draw';
  perform pg_temp.expect_error(format('select public.pick_card(%L, 2)', mid), 'pick_invalid');
  r := public.pick_card(mid, 1);
  assert jsonb_array_length(r->'hand') = 1 and jsonb_array_length(r->'offer') = 0;
  perform pg_temp.expect_error(format('select public.pick_card(%L, 0)', mid), 'no_offer');
  -- Opponents see how many cards you hold, never which.
  perform pg_temp.as_user(hamza::text);
  r := public.match_state(mid);
  assert (select (p->>'cards')::int from jsonb_array_elements(r->'chaos'->'players') p where p->>'user_id' = sara::text) = 1;
  assert not (r->'chaos'->'players')::text like '%hand%', 'no hands in the public list';
  assert r->'chaos'->'me'->'hand' = '[]'::jsonb, 'your own hand only';

  -- Attacks need a target with two rivals.
  reset role;
  update public.match_players set hand = '{ink,frost}' where match_id = mid and user_id = sara;
  update public.match_players set hand = '{mirror,spyglass}', mirror_until = now() + interval '45 seconds' where match_id = mid and user_id = hamza;
  perform pg_temp.as_user(sara::text);
  perform pg_temp.expect_error(format('select public.play_card(%L, 0)', mid), 'target_invalid');
  perform pg_temp.expect_error(format('select public.play_card(%L, 0, %L)', mid, sara), 'target_invalid');
  -- Hamza's Mirror is up: Ink comes back at Sara.
  r := public.play_card(mid, 0, hamza);
  assert jsonb_array_length(r->'hand') = 1 and r->'hand'->>0 = 'frost' and (r->>'bounced')::int = 1;
  reset role;
  assert (select target_id = sara and from_id = hamza and reflected from public.match_effects where id = (r->>'effect')::bigint), 'ink bounced';
  assert (select mirror_until is null from public.match_players where match_id = mid and user_id = hamza), 'mirror breaks';
  assert (select payload->'event'->>'type' from realtime.messages where topic = 'match:' || mid and event = 'chaos' order by id desc limit 1) = 'bounced';
  -- Frost at Omar lands after the warning.
  perform pg_temp.as_user(sara::text);
  r := public.play_card(mid, 0, omar);
  reset role;
  assert (select lands_at > now() and target_id = omar from public.match_effects where id = (r->>'effect')::bigint), 'frost in the air';
  select id into ink from public.match_effects where match_id = mid and kind = 'ink';
  select id into frost from public.match_effects where match_id = mid and kind = 'frost';
  -- Sara's own ink: wipe it off.
  perform pg_temp.as_user(sara::text);
  perform public.fight_effect(mid, ink, 'wipe');
  reset role;
  assert (select ends_at <= now() + interval '1 second' from public.match_effects where match_id = mid and kind = 'ink'), 'ink wiped';
  -- Omar chips the frost.
  perform pg_temp.as_user(omar::text);
  r := public.fight_effect(mid, frost, 'chip', 4);
  reset role;
  assert (select ends_at < lands_at + interval '5 seconds' from public.match_effects where match_id = mid and kind = 'frost'), 'chipped 2 s off';
  perform pg_temp.as_user(sara::text);
  perform pg_temp.expect_error(format('select public.fight_effect(%L, %s, %L)', mid, frost, 'chip'), 'no_effect');
  -- Raising a Mirror turns around an attack already in the air.
  reset role;
  update public.match_players set hand = '{ink}' where match_id = mid and user_id = sara;
  perform pg_temp.as_user(sara::text);
  perform public.play_card(mid, 0, hamza);
  perform pg_temp.as_user(hamza::text);
  r := public.play_card(mid, 0);
  assert (r->>'bounced')::int = 1, 'mirror caught it: ' || r::text;
  reset role;
  assert (select count(*) from public.match_effects where match_id = mid and kind = 'ink' and target_id = sara and reflected) = 2;
  -- Spyglass shows each rival's cells left.
  perform pg_temp.as_user(hamza::text);
  r := public.play_card(mid, 0);
  assert jsonb_array_length(r->'peek') = 2 and r->>'card' = 'spyglass', 'spyglass: ' || r::text;
  perform pg_temp.expect_error(format('select public.play_card(%L, 0)', mid), 'no_card');
end $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.resign_match((select v from t_ids where k = 'xm'));
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.resign_match((select v from t_ids where k = 'xm'));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'xr', public.rematch((select v from t_ids where k = 'xm'));
do $$ begin assert (select chaos from public.match_requests where id = (select v from t_ids where k = 'xr')), 'rematch keeps chaos'; end $$;
-- Plain versus sends no cues.
reset role;
update public.match_requests set status = 'cancelled' where status = 'open';
update public.matches set status = 'finished' where status = 'playing';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into t_ids select 'y', public.create_match_request(array['22222222-2222-2222-2222-222222222222']::uuid[], 'versus', 'easy', 3);
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into t_ids select 'ym', public.respond_match_request((select v from t_ids where k = 'y'), true);
reset role;
update public.matches set starts_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'ym');
do $$
declare mid uuid := (select v from t_ids where k = 'ym'); g text; s text; c int;
begin
  select givens into g from public.matches where id = mid;
  select solution into s from private.match_solutions where match_id = mid;
  perform pg_temp.as_user('22222222-2222-2222-2222-222222222222');
  c := position('0' in g) - 1;
  perform public.submit_move(mid, 1, c, substr(s, c + 1, 1)::int);
  reset role;
  assert not (select payload ? 'box' from realtime.messages where topic = 'match:' || mid and event = 'progress' order by id desc limit 1), 'no box in plain versus';
end $$;
-- Cards and charge are not readable from the table.
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.expect_error($$select hand from public.match_players limit 1$$, 'permission denied for table match_players');
select user_id, correct_cells from public.match_players limit 1;
