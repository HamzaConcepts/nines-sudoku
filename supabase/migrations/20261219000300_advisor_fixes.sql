-- Fixes from the Supabase security and performance advisors (applied to the live project 2026-12-19).

-- Security: pin search_path on the three private helpers that lacked it.
alter function private.me() set search_path = '';
alter function private.match_ms(public.matches) set search_path = '';
alter function private.transform_puzzle(text, text) set search_path = '';

-- Performance: evaluate auth.uid() once per query, not once per row.
alter policy "sender and receiver read friend requests" on public.friend_requests
  using ((select auth.uid()) = from_id or (select auth.uid()) = to_id);
alter policy "friends read their friendship" on public.friendships
  using ((select auth.uid()) = user_a or (select auth.uid()) = user_b);
alter policy "blocker reads blocks" on public.blocks
  using (blocker_id = (select auth.uid()));
alter policy "owner reads solo results" on public.solo_results
  using (user_id = (select auth.uid()));
alter policy "versus: own moves; co-op: all moves" on public.match_moves
  using (public.is_match_player(match_id)
         and (user_id = (select auth.uid())
              or exists (select 1 from public.matches m where m.id = match_moves.match_id and m.mode = 'coop')));
alter policy "nines: receive broadcasts" on realtime.messages
  using ((select realtime.topic()) = 'user:' || (select auth.uid())::text
         or (select realtime.topic()) = 'online'
         or ((select realtime.topic()) like 'match:%'
             and public.is_match_player(nullif(substr((select realtime.topic()), 7), '')::uuid)));

-- Performance: cover foreign keys with indexes.
create index if not exists blocks_blocked_id_idx on public.blocks (blocked_id);
create index if not exists match_moves_user_id_idx on public.match_moves (user_id);
create index if not exists match_requests_from_id_idx on public.match_requests (from_id);
create index if not exists match_requests_match_id_idx on public.match_requests (match_id);
create index if not exists matches_request_id_idx on public.matches (request_id);
create index if not exists matches_winner_id_idx on public.matches (winner_id);
