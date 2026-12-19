-- Web Push: friend and match requests reach a player even when Nines is closed.
-- The database calls the "push" Edge Function through pg_net. The function keeps
-- its VAPID key pair in private.app_config (it makes one on first run), so no
-- secret ever has to be copied by hand.

create extension if not exists pg_net with schema extensions;

create table if not exists private.app_config (
  key text primary key,
  value text not null
);
-- Shared secret the database sends to the Edge Function.
insert into private.app_config (key, value) values ('push_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (key) do nothing;
-- Where the function lives. Change this if the project moves.
insert into private.app_config (key, value) values ('push_url', 'https://vgxtdoovbrfqfsonrvwy.supabase.co/functions/v1/push')
  on conflict (key) do nothing;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
-- No policies: only the functions below touch it.

create or replace function public.save_push_subscription(endpoint text, p256dh text, auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  if endpoint !~ '^https://' or length(endpoint) > 1000 then raise exception 'subscription_invalid'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
    values (save_push_subscription.endpoint, uid, save_push_subscription.p256dh, save_push_subscription.auth)
    on conflict on constraint push_subscriptions_pkey do update
      set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- Keep at most 5 devices per player.
  delete from public.push_subscriptions s where s.user_id = uid and s.endpoint not in (
    select x.endpoint from public.push_subscriptions x where x.user_id = uid order by x.created_at desc limit 5);
end $$;

create or replace function public.delete_push_subscription(endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions s where s.endpoint = delete_push_subscription.endpoint and s.user_id = (select auth.uid());
$$;

-- The public half of the VAPID pair, for the browser to subscribe with.
create or replace function public.push_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select value from private.app_config where key = 'vapid_public';
$$;

-- For the Edge Function only (service role).
create or replace function public.push_config()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(key, value) from private.app_config where key in ('push_secret', 'vapid_public', 'vapid_private');
$$;

create or replace function public.push_set_vapid(pub text, priv text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- First writer wins, so two cold starts can't end up with different keys.
  insert into private.app_config (key, value) values ('vapid_public', pub) on conflict (key) do nothing;
  insert into private.app_config (key, value) values ('vapid_private', priv) on conflict (key) do nothing;
  return public.push_config();
end $$;

create or replace function public.push_targets(uid uuid)
returns table (endpoint text, p256dh text, auth text) language sql stable security definer set search_path = '' as $$
  select s.endpoint, s.p256dh, s.auth from public.push_subscriptions s where s.user_id = uid;
$$;

create or replace function public.push_forget(endpoints text[])
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions s where s.endpoint = any (endpoints);
$$;

-- Queue a push to one player, if they have a device subscribed.
create or replace function private.push(uid uuid, title text, body text, url text, tag text)
returns void language plpgsql security definer set search_path = '' as $$
declare cfg jsonb;
begin
  if not exists (select 1 from public.push_subscriptions s where s.user_id = uid) then return; end if;
  select jsonb_object_agg(key, value) into cfg from private.app_config where key in ('push_secret', 'push_url');
  perform net.http_post(
    url := cfg->>'push_url',
    body := jsonb_build_object('user_id', uid, 'title', title, 'body', body, 'url', url, 'tag', tag),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', cfg->>'push_secret'),
    timeout_milliseconds := 5000);
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;

create or replace function private.level_name(d text) returns text language sql immutable set search_path = '' as $$
  select case d when 'snack' then 'Snack Size' when 'easy' then 'Sunday Stroll' when 'medium' then 'Brain Jog'
    when 'hard' then 'Sweaty Palms' when 'expert' then 'Galaxy Brain' else d end;
$$;

-- Realtime for open apps, plus a push for the requests a player would want to know about.
create or replace function private.notify(topic text, event text, payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid; who text; r record;
begin
  begin
    perform realtime.send(payload, event, topic, true);
  exception when others then
    -- Realtime is a speed-up; the database is the record. Never fail a move over it.
    raise warning 'realtime.send failed: %', sqlerrm;
  end;
  if topic not like 'user:%' or event not in ('friend_request', 'friend_accepted', 'match_request') then return; end if;
  begin
    uid := substr(topic, 6)::uuid;
    if event = 'friend_request' then
      select p.username into who from public.friend_requests f join public.profiles p on p.id = f.from_id where f.id = (payload->>'id')::uuid;
      perform private.push(uid, 'Friend request', coalesce(who, 'Someone') || ' wants to be friends on Nines.', '/friends', 'friend-' || (payload->>'id'));
    elsif event = 'friend_accepted' then
      select p.username into who from public.friend_requests f join public.profiles p on p.id = f.to_id where f.id = (payload->>'id')::uuid;
      perform private.push(uid, 'New friend', coalesce(who, 'Your friend') || ' accepted your friend request.', '/friends', 'friend-' || (payload->>'id'));
    else
      select p.username, mr.mode, mr.difficulty into r from public.match_requests mr join public.profiles p on p.id = mr.from_id where mr.id = (payload->>'request_id')::uuid;
      perform private.push(uid, 'Match request',
        coalesce(r.username, 'A friend') || ' wants to play ' || case r.mode when 'coop' then 'Co-op' else 'Versus' end || ', ' || private.level_name(r.difficulty) || '.',
        '/lobby/' || (payload->>'request_id'), 'match-' || (payload->>'request_id'));
    end if;
  exception when others then
    raise warning 'push failed: %', sqlerrm;
  end;
end $$;

revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
revoke execute on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.push_public_key() to anon, authenticated;
revoke execute on function public.push_config() from public, anon, authenticated;
revoke execute on function public.push_set_vapid(text, text) from public, anon, authenticated;
revoke execute on function public.push_targets(uuid) from public, anon, authenticated;
revoke execute on function public.push_forget(text[]) from public, anon, authenticated;
grant execute on function public.push_config() to service_role;
grant execute on function public.push_set_vapid(text, text) to service_role;
grant execute on function public.push_targets(uuid) to service_role;
grant execute on function public.push_forget(text[]) to service_role;
revoke execute on function private.push(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function private.level_name(text) from public, anon, authenticated;
