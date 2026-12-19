-- host_seen starts empty and is set by the lobby's first ping, so requests made
-- by an app version without the ping are never cancelled by the sweep.
alter table public.match_requests alter column host_seen drop not null, alter column host_seen drop default;
update public.match_requests set host_seen = null where status = 'open';

create or replace function private.sweep_requests()
returns void language plpgsql security definer set search_path = public, private as $$
declare r record;
begin
  for r in update public.match_requests set status = 'expired' where status = 'open' and expires_at < now() returning id loop
    perform private.notify_lobby(r.id);
  end loop;
  for r in update public.match_requests set status = 'cancelled'
           where status = 'open' and host_seen is not null and host_seen < now() - interval '45 seconds' returning id loop
    perform private.notify_lobby(r.id);
  end loop;
end $$;
revoke execute on function private.sweep_requests() from public, anon, authenticated;
