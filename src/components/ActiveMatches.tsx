"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";
import { LEVELS } from "@/game/levels";
import { modeName } from "@/game/modes";
import { Badge } from "./Badge";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

export interface ActiveMatch {
  id: string; mode: string; interactive: boolean; chaos: boolean; difficulty: string; starts_at: string;
  others: { username: string; badge_colour: number }[];
}

interface Row {
  matches: {
    id: string; mode: string; interactive: boolean; chaos: boolean; difficulty: string; starts_at: string;
    match_players: { user_id: string; outcome: string | null; profiles: { username: string; badge_colour: number } | null }[];
  };
}

/** Matches I'm still in (not finished, not left), newest first. */
export function useActiveMatches() {
  const { profile, version } = useSession();
  const [list, setList] = useState<ActiveMatch[]>([]);
  const [tick, setTick] = useState(0);
  // Coming back to the app (or a tab) re-checks, since a match can start while we're away.
  useEffect(() => {
    const onVisible = () => { if (!document.hidden) setTick((t) => t + 1); };
    document.addEventListener("visibilitychange", onVisible);
    const t = setInterval(onVisible, 20000);
    return () => { document.removeEventListener("visibilitychange", onVisible); clearInterval(t); };
  }, []);
  useEffect(() => {
    if (!profile) return;
    let stale = false;
    (async () => {
      const { data } = await supabaseBrowser()
        .from("match_players")
        .select("matches!inner(id, mode, interactive, chaos, difficulty, starts_at, status, match_players(user_id, outcome, profiles(username, badge_colour)))")
        .eq("user_id", profile.id)
        .is("outcome", null)
        .eq("matches.status", "playing");
      if (stale) return;
      const rows = ((data ?? []) as unknown as Row[]).map(({ matches: m }) => ({
        id: m.id, mode: m.mode, interactive: m.interactive, chaos: m.chaos, difficulty: m.difficulty, starts_at: m.starts_at,
        others: m.match_players.filter((p) => p.user_id !== profile.id && p.profiles).map((p) => p.profiles!),
      }));
      rows.sort((a, b) => b.starts_at.localeCompare(a.starts_at));
      setList(rows);
    })();
    return () => { stale = true; };
  }, [profile, version, tick]);
  return list;
}

function names(others: ActiveMatch["others"]) {
  const n = others.map((o) => o.username);
  if (n.length <= 1) return n[0] ?? "friends";
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** Home page card: get back into a match you left the screen of. */
export function ActiveMatches() {
  const list = useActiveMatches();
  if (!list.length) return null;
  return (
    <section className="card tile" aria-label="Games in progress">
      <p className="overline"><span className="live-dot" style={{ color: "var(--brand)", marginRight: 8 }} aria-hidden />In progress</p>
      <ul className="list">
        {list.map((m) => (
          <li key={m.id}>
            {m.others[0] && <Badge name={m.others[0].username} colour={m.others[0].badge_colour} />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{modeName(m)} with {names(m.others)}</strong>
              <p className="muted" style={{ fontSize: 14 }}>{LEVEL[m.difficulty] ?? m.difficulty}</p>
            </div>
            <Link className="btn btn-primary" href={`/match/${m.id}`}>Rejoin</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
