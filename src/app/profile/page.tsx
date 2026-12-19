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

interface Solo { games: number; wins: number; best_ms: number | null; avg_ms: number | null; streak: number }
interface H2H { opponent_id: string; username: string; badge_colour: number; games: number; wins: number; losses: number; draws: number }
const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

function Profile() {
  const { profile, set } = useSession();
  const [stats, setStats] = useState<{ solo: Record<string, Solo>; head_to_head: H2H[] } | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { void supabaseBrowser().rpc("player_stats").then(({ data }) => setStats(data)); }, []);
  if (!profile) return null;

  return (
    <main className="page">
      <div className="row" style={{ gap: 16 }}>
        <Badge name={profile.username} colour={profile.badge_colour} size={56} />
        <div style={{ flex: 1 }}>
          <h1 style={{ fontSize: 28 }}>{profile.username}</h1>
        </div>
        {!editing && <button className="btn" onClick={() => setEditing(true)}>Edit profile</button>}
      </div>
      {editing && (
        <div className="card">
          <UsernameForm initial={profile.username} initialColour={profile.badge_colour} submitLabel="Save"
            onDone={(p) => { set({ profile: p }); setEditing(false); }} />
          <button className="btn btn-text" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      )}
      <section className="stack">
        <h2>Solo</h2>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }} className="tabular">
          <thead>
            <tr style={{ textAlign: "left" }} className="overline">
              <th style={{ padding: "8px 0" }}>Level</th><th>Played</th><th>Won</th><th>Best</th><th>Average</th><th>Streak</th>
            </tr>
          </thead>
          <tbody>
            {DIFFICULTIES.map((d) => {
              const x = stats?.solo?.[d];
              return (
                <tr key={d} style={{ borderTop: "1px solid var(--rule)" }}>
                  <td style={{ padding: "12px 0", fontWeight: 600 }}>{LEVEL[d]}</td>
                  <td>{x?.games ?? 0}</td><td>{x?.wins ?? 0}</td>
                  <td>{x?.best_ms ? formatTime(x.best_ms) : "–"}</td>
                  <td>{x?.avg_ms ? formatTime(x.avg_ms) : "–"}</td>
                  <td>{x?.streak ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <section className="stack">
        <h2>Head to head</h2>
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
      <section className="stack">
        <button className="btn btn-block" onClick={signOut}>Sign out</button>
        {!confirmDelete ? (
          <button className="btn btn-text" style={{ color: "var(--error)" }} onClick={() => setConfirmDelete(true)}>Delete account</button>
        ) : (
          <div className="card">
            <p>Delete your account, friends and stats? This cannot be undone.</p>
            <div className="row">
              <button className="btn" onClick={() => setConfirmDelete(false)}>Keep account</button>
              <button className="btn btn-primary" style={{ background: "var(--error)", borderColor: "var(--error)" }}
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
