-- Scheduled sweeps with Supabase Cron (pg_cron). Free tier includes it.
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule('nines-sweep-requests', '30 seconds', $$select private.sweep_requests()$$);
select cron.schedule('nines-sweep-matches', '15 seconds', $$select private.sweep_matches()$$);
select cron.schedule('nines-prune-moves', '17 3 * * *', $$select private.prune_moves()$$);
