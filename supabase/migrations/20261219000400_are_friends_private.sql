-- are_friends is callable over the API; only answer about friendships that include the caller.
create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) in (a, b)
     and exists (select 1 from public.friendships where user_a = least(a, b) and user_b = greatest(a, b));
$$;
