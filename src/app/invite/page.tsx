"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { SignInGate } from "@/components/SignInGate";
import { Difficulty, DIFFICULTIES } from "@/engine";
import { errorText } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useFriends } from "@/lib/useFriends";
import { LEVELS } from "@/game/levels";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));
interface Choice { mode: "versus" | "coop"; difficulty: Difficulty; versusMistakes: 1 | 3; coopMistakes: 3 | 5; timeLimit: 0 | 10 | 20 | 30 }
const DEFAULT: Choice = { mode: "versus", difficulty: "medium", versusMistakes: 3, coopMistakes: 3, timeLimit: 0 };

function Invite() {
  const router = useRouter();
  const params = useSearchParams();
  const { online } = useSession();
  const { friends, loaded } = useFriends();
  const [picked, setPicked] = useState<string[]>([]);
  const [c, setC] = useState<Choice>(DEFAULT);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try { setC({ ...DEFAULT, ...JSON.parse(localStorage.getItem("nines-invite") ?? "{}") }); } catch {}
    const f = params.get("friend");
    if (f) setPicked([f]);
  }, [params]);
  const update = (p: Partial<Choice>) => { const n = { ...c, ...p }; setC(n); localStorage.setItem("nines-invite", JSON.stringify(n)); };

  const max = c.mode === "versus" ? 1 : 3;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : max === 1 ? [id] : p.length < max ? [...p, id] : p));
  useEffect(() => { if (c.mode === "versus" && picked.length > 1) setPicked((p) => p.slice(0, 1)); }, [c.mode, picked.length]);

  const send = async () => {
    setBusy(true); setErr("");
    const { data, error } = await supabaseBrowser().rpc("create_match_request", {
      friend_ids: picked, mode: c.mode, difficulty: c.difficulty,
      mistake_limit: c.mode === "versus" ? c.versusMistakes : c.coopMistakes,
      time_limit_min: c.mode === "coop" && c.timeLimit ? c.timeLimit : null,
    });
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    router.push(`/lobby/${data}`);
  };

  const sorted = [...friends].sort((a, b) => Number(Boolean(online[b.id])) - Number(Boolean(online[a.id])) || a.username.localeCompare(b.username));

  return (
    <main className="page">
      <h1>Play with a friend</h1>
      <section className="stack">
        <p className="overline">Mode</p>
        <div className="seg" role="group" aria-label="Mode">
          <button aria-pressed={c.mode === "versus"} onClick={() => update({ mode: "versus" })}>Versus</button>
          <button aria-pressed={c.mode === "coop"} onClick={() => update({ mode: "coop" })}>Co-op</button>
        </div>
        <p className="muted" style={{ fontSize: 14 }}>
          {c.mode === "versus" ? "Same puzzle, separate boards. First correct board wins. You never see each other's digits." : "One shared board for 2 to 4 players. Solve it together."}
        </p>
      </section>
      <section className="stack">
        <p className="overline">{c.mode === "versus" ? "Pick a friend" : "Pick up to three friends"}</p>
        {loaded && !friends.length && <p className="muted">Add friends first, on the Friends tab.</p>}
        <ul className="list">
          {sorted.map((f) => (
            <li key={f.id}>
              <label className="row" style={{ flex: 1, cursor: "pointer" }}>
                <input type={max === 1 ? "radio" : "checkbox"} name="friend" checked={picked.includes(f.id)} onChange={() => toggle(f.id)} style={{ width: 20, height: 20 }} />
                <Badge name={f.username} colour={f.badge_colour} />
                <strong style={{ flex: 1 }}>{f.username}</strong>
                {online[f.id] === "online" && <span className="chip chip-online">Online</span>}
                {online[f.id] === "in_game" && <span className="chip">In a game</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section className="stack">
        <p className="overline">Difficulty</p>
        <div className="seg seg-wrap" role="group" aria-label="Difficulty">
          {DIFFICULTIES.map((d) => <button key={d} aria-pressed={c.difficulty === d} onClick={() => update({ difficulty: d })} style={{ ["--seg-on" as string]: `var(--lvl-${d})` }}>{LEVEL[d]}</button>)}
        </div>
        <p className="overline">{c.mode === "versus" ? "Mistakes allowed (each)" : "Mistakes allowed (team)"}</p>
        <div className="seg" role="group" aria-label="Mistakes">
          {c.mode === "versus"
            ? ([3, 1] as const).map((n) => <button key={n} aria-pressed={c.versusMistakes === n} onClick={() => update({ versusMistakes: n })}>{n}</button>)
            : ([3, 5] as const).map((n) => <button key={n} aria-pressed={c.coopMistakes === n} onClick={() => update({ coopMistakes: n })}>{n}</button>)}
        </div>
        {c.mode === "coop" && (
          <>
            <p className="overline">Time limit</p>
            <div className="seg" role="group" aria-label="Time limit">
              {([0, 10, 20, 30] as const).map((n) => <button key={n} aria-pressed={c.timeLimit === n} onClick={() => update({ timeLimit: n })}>{n ? `${n} min` : "None"}</button>)}
            </div>
          </>
        )}
      </section>
      {err && <p className="error-text" role="alert">{err}</p>}
      <button className="btn btn-primary btn-block" disabled={!picked.length || busy} onClick={send}>Send request</button>
    </main>
  );
}

export default function Page() {
  return <SignInGate next="/invite"><Suspense><Invite /></Suspense></SignInGate>;
}
