"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { errorText } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Badge } from "./Badge";
import { LEVELS } from "@/game/levels";
import { modeName } from "@/game/modes";
import { usePanel } from "@/lib/panel";

export interface IncomingMatch {
  id: string; mode: string; interactive?: boolean; chaos?: boolean; difficulty: string; expires_at: string; status: string; created_at: string;
  from: { username: string; badge_colour: number };
  response: string;
}

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

/** Match requests sent to me, newest first. `all` includes closed ones from the last 24 hours. */
export function useIncomingMatches(all = false) {
  const { profile, version } = useSession();
  const [list, setList] = useState<IncomingMatch[]>([]);
  useEffect(() => {
    if (!profile) return;
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    (async () => {
      const { data } = await supabaseBrowser()
        .from("match_invitees")
        .select("response, match_requests!inner(id, mode, interactive, chaos, difficulty, expires_at, status, created_at, profiles!match_requests_from_id_fkey(username, badge_colour))")
        .eq("user_id", profile.id)
        .gte("match_requests.created_at", since);
      const rows = (data ?? []).map((r) => {
        const m = (r as unknown as { match_requests: IncomingMatch & { profiles: IncomingMatch["from"] } }).match_requests;
        return { ...m, from: m.profiles, response: r.response as string };
      });
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      setList(all ? rows : rows.filter((r) => r.status === "open" && r.response === "waiting" && new Date(r.expires_at) > new Date()));
    })();
  }, [profile, version, all]);
  return list;
}

export function MatchRequestRow({ r }: { r: IncomingMatch }) {
  const [err, setErr] = useState("");
  const live = r.status === "open" && new Date(r.expires_at) > new Date();
  const decline = async () => {
    const { error } = await supabaseBrowser().rpc("respond_match_request", { request_id: r.id, join_it: false });
    if (error) setErr(errorText(error));
    useSession.getState().bump();
  };
  return (
    <li style={live ? undefined : { opacity: 0.55 }}>
      <Badge name={r.from.username} colour={r.from.badge_colour} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>{r.from.username}</strong>
        <p className="muted req-meta" style={{ fontSize: 14 }}>
          {modeName(r)} · {LEVEL[r.difficulty]}{live ? (r.response === "joined" ? " · You joined" : "") : r.status === "started" ? " · Played" : " · Missed"}
        </p>
        {err && <p className="error-text">{err}</p>}
      </div>
      {live && r.response === "waiting" && <button className="btn btn-text" onClick={decline}>Not now</button>}
      {live ? <Link className="btn btn-primary" href={`/lobby/${r.id}`}>Join</Link> : null}
    </li>
  );
}

export function IncomingRequests() {
  const list = useIncomingMatches();
  if (!list.length) return null;
  return (
    <section className="stack">
      <p className="overline"><span className="live-dot" style={{ color: "var(--brand)", marginRight: 8 }} aria-hidden />Waiting for you</p>
      <ul className="list requests-list">{list.map((r) => <MatchRequestRow key={r.id} r={r} />)}</ul>
      {list.length > 1 && (
        <button type="button" className="btn btn-text phone-only" style={{ alignSelf: "flex-start" }} onClick={() => usePanel.getState().show("inbox")}>
          {list.length - 1} more in your inbox
        </button>
      )}
    </section>
  );
}
