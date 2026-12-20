"use client";
import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { formatTime } from "@/components/Controls";
import { SignInGate } from "@/components/SignInGate";
import { UsernameForm } from "@/components/UsernameForm";
import { DIFFICULTIES } from "@/engine";
import { signOut } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";
import { LEVELS } from "@/game/levels";
import { Panel } from "@/components/Panel";

interface Solo { games: number; wins: number; best_ms: number | null; avg_ms: number | null; streak: number }
interface H2H { opponent_id: string; username: string; badge_colour: number; games: number; wins: number; losses: number; draws: number }
const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

function Profile() {
  const { profile, set } = useSession();
  const [stats, setStats] = useState<{ solo: Record<string, Solo>; head_to_head: H2H[] } | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { void supabaseBrowser().rpc("player_stats").then(({ data }) => setStats(data)); }, []);
  const [showH2h, setShowH2h] = useState(false);
  if (!profile) return null;
  const h2hList = (
      <section className="stack">
        <div className="row"><h2 style={{ flex: 1 }}>Head to head</h2>{!!stats?.head_to_head?.length && <span className="overline">W–L–D</span>}</div>
        {!stats?.head_to_head?.length && <p className="muted">Finish a versus match to start a record.</p>}
        <ul className="list">
          {stats?.head_to_head?.map((h) => (
            <li key={h.opponent_id}>
              <Badge name={h.username} colour={h.badge_colour} />
              <strong style={{ flex: 1 }}>{h.username}</strong>
              <span className="tabular">{h.wins}–{h.losses}{h.draws ? `–${h.draws}` : ""}</span>
            </li>
          ))}
        </ul>
      </section>
  );

  return (
    <main className="page">
      <div className="row" style={{ gap: 16 }}>
        <Badge name={profile.username} colour={profile.badge_colour} size={56} />
        <div style={{ flex: 1 }}>
          <h1 style={{ fontSize: 28 }}>{profile.username}</h1>
        </div>
        {!editing && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      {stats && (() => {
        const all = Object.values(stats.solo ?? {});
        const games = all.reduce((n, x) => n + x.games, 0);
        const wins = all.reduce((n, x) => n + x.wins, 0);
        const streak = Math.max(0, ...all.map((x) => x.streak));
        const h = (stats.head_to_head ?? []).reduce((n, x) => n + x.wins, 0);
        return (
          <div className="stat-row">
            <div><strong>{games}</strong><span>Solo games</span></div>
            <div><strong>{games ? Math.round((100 * wins) / games) : 0}%</strong><span>Solved</span></div>
            <div><strong>{streak}</strong><span>Top streak</span></div>
            <div><strong>{h}</strong><span>Versus wins</span></div>
          </div>
        );
      })()}
      {editing && (
        <div className="card">
          <UsernameForm initial={profile.username} initialColour={profile.badge_colour} submitLabel="Save"
            onDone={(p) => { set({ profile: p }); setEditing(false); }} />
          <button className="btn btn-text" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      )}
      <section className="stack">
        <h2>Solo</h2>
        <table className="stats-table tabular">
          <thead>
            <tr>
              <th>Level</th><th>Played</th><th>Won</th><th>Best</th><th className="hide-phone">Avg</th><th>Streak</th>
            </tr>
          </thead>
          <tbody>
            {DIFFICULTIES.map((d) => {
              const x = stats?.solo?.[d];
              return (
                <tr key={d} style={x?.games ? undefined : { opacity: 0.45 }}>
                  <td><span className="lvl-dot" style={{ background: `var(--lvl-${d})` }} aria-hidden />{LEVEL[d]}</td>
                  <td>{x?.games ?? 0}</td><td>{x?.wins ?? 0}</td>
                  <td>{x?.best_ms ? formatTime(x.best_ms) : "–"}</td>
                  <td className="hide-phone">{x?.avg_ms ? formatTime(x.avg_ms) : "–"}</td>
                  <td>{x?.streak ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <div className="phone-hide">{h2hList}</div>
      {!!stats?.head_to_head?.length && (
        <button type="button" className="summary-btn phone-only" onClick={() => setShowH2h(true)}>
          <span><strong>Head to head</strong> · {stats.head_to_head.length} {stats.head_to_head.length === 1 ? "rival" : "rivals"}</span>
          <span className="muted">See all ›</span>
        </button>
      )}
      {showH2h && <Panel title="Head to head" onClose={() => setShowH2h(false)}>{h2hList}</Panel>}
      <section className="stack">
        <div className="row" style={{ justifyContent: "space-between", borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
          <button className="btn btn-text" onClick={signOut}>Sign out</button>
          {!confirmDelete && <button className="btn btn-text" style={{ color: "var(--error)" }} onClick={() => setConfirmDelete(true)}>Delete account</button>}
        </div>
        {confirmDelete && (
          <div className="card">
            <p>Delete your account, friends and stats? This cannot be undone.</p>
            <div className="row">
              <button className="btn btn-primary" onClick={() => setConfirmDelete(false)}>Keep account</button>
              <button className="btn btn-danger"
                onClick={async () => { await supabaseBrowser().rpc("delete_account"); await signOut(); }}>Delete</button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}

export default function Page() {
  return <SignInGate next="/profile"><Profile /></SignInGate>;
}
