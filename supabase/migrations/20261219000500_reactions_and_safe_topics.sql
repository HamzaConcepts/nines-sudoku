-- Reactions between players, and topic parsing that can never throw.

-- match:<uuid> -> uuid, or null for any other topic (no failed casts inside policies).
create or replace function public.topic_match_id(t text)
returns uuid language sql immutable set search_path = '' as $$
  select case when t ~ '^match:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then substr(t, 7)::uuid end;
$$;
grant execute on function public.topic_match_id(text) to authenticated;

alter policy "nines: receive broadcasts" on realtime.messages
  using (
    (select realtime.topic()) = 'user:' || (select auth.uid())::text
    or (select realtime.topic()) = 'online'
    or public.is_match_player(public.topic_match_id((select realtime.topic())))
  );

-- Players may send: reactions in any match they play; cursors only in co-op.
alter policy "nines: send cursors and presence" on realtime.messages
  with check (
    ((select realtime.topic()) = 'online' and extension = 'presence')
    or (
      extension = 'broadcast'
      and public.is_match_player(public.topic_match_id((select realtime.topic())))
      and (
        event = 'react'
        or (event = 'cursor' and exists (select 1 from public.matches m
                                         where m.id = public.topic_match_id((select realtime.topic())) and m.mode = 'coop'))
      )
    )
  );
