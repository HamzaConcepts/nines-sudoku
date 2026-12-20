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
import { LevelPicker } from "@/components/LevelPicker";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));
interface Choice { mode: "versus" | "chaos" | "coop"; interactive: boolean; difficulty: Difficulty; versusMistakes: 1 | 3; coopMistakes: 3 | 5; timeLimit: 0 | 10 | 20 | 30 }
const MODE_NAME = { versus: "Versus", chaos: "Chaos", coop: "Co-op" } as const;
const DEFAULT: Choice = { mode: "versus", interactive: true, difficulty: "medium", versusMistakes: 3, coopMistakes: 3, timeLimit: 0 };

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

  // Up to five players in either mode: you and four friends.
  const max = 4;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < max ? [...p, id] : p));

  // Chaos is versus with cards: same race rules.
  const race = c.mode !== "coop";
  const send = async () => {
    setBusy(true); setErr("");
    const { data, error } = await supabaseBrowser().rpc("create_match_request", {
      friend_ids: picked, mode: race ? "versus" : "coop", difficulty: c.difficulty,
      mistake_limit: race ? c.versusMistakes : c.coopMistakes,
      time_limit_min: c.mode === "coop" && c.timeLimit ? c.timeLimit : null,
      interactive: c.mode === "versus" && c.interactive,
      chaos: c.mode === "chaos",
    });
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    router.push(`/lobby/${data}`);
  };

  const pickedNames = (() => {
    const names = picked.map((id) => friends.find((f) => f.id === id)?.username ?? "").filter(Boolean);
    return names.length > 2 ? `${names.length} friends` : names.join(" and ");
  })();
  const sorted = [...friends].sort((a, b) => Number(Boolean(online[b.id])) - Number(Boolean(online[a.id])) || a.username.localeCompare(b.username));

  return (
    <main className="page">
      <h1>Play with a friend</h1>
      <section className="stack">
        <p className="overline">Mode</p>
        <div className="seg" role="group" aria-label="Mode">
          <button aria-pressed={c.mode === "versus"} onClick={() => update({ mode: "versus" })}>Versus</button>
          <button aria-pressed={c.mode === "chaos"} onClick={() => update({ mode: "chaos" })}>Chaos</button>
          <button aria-pressed={c.mode === "coop"} onClick={() => update({ mode: "coop" })}>Co-op</button>
        </div>
        <p className="muted" style={{ fontSize: 14 }}>
          {c.mode === "versus" ? "Same puzzle, your own boards. First correct board wins."
            : c.mode === "chaos" ? "A race with cards. Solve to charge your meter, then throw Ink, Frost or Fog at rivals."
            : "One shared board. Solve it together."}{" "}
          <a href="/rules" style={{ color: "var(--brand)" }}>How it works</a>
        </p>
        {c.mode === "versus" && (
          <label className="row" style={{ cursor: "pointer", alignItems: "flex-start", gap: 12 }}>
            <input type="checkbox" checked={c.interactive} onChange={(e) => update({ interactive: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2, flex: "none" }} />
            <span>
              <strong>Interactive</strong>
              <span className="muted" style={{ display: "block", fontSize: 14 }}>
                See where the others are working and when they finish a row, never their digits.
              </span>
            </span>
          </label>
        )}
      </section>
      <section className="stack">
        <p className="overline">Pick up to four friends{picked.length ? ` · ${picked.length} of ${max}` : ""}</p>
        {loaded && !friends.length && <p className="muted">Add friends first, on the Friends tab.</p>}
        <ul className="list">
          {sorted.map((f) => (
            <li key={f.id}>
              <label className="row" style={{ flex: 1, cursor: "pointer" }}>
                <input type="checkbox" name="friend" checked={picked.includes(f.id)} disabled={!picked.includes(f.id) && picked.length >= max} onChange={() => toggle(f.id)} style={{ width: 20, height: 20 }} />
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
        <LevelPicker value={c.difficulty} onChange={(d) => update({ difficulty: d })} />
      </section>
      <section className="stack">
        <p className="overline">{race ? "Mistakes allowed (each)" : "Mistakes allowed (team)"}</p>
        <div className="seg" role="group" aria-label="Mistakes">
          {race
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
      <div className="sticky-action">
        {!picked.length && <p className="muted" style={{ fontSize: 13, textAlign: "center" }}>Pick at least one friend</p>}
        <button className="btn btn-primary btn-block" disabled={!picked.length || busy} onClick={send}>
          {picked.length ? `Invite ${pickedNames} · ${MODE_NAME[c.mode]}` : "Send request"}
        </button>
      </div>
    </main>
  );
}

export default function Page() {
  return <SignInGate next="/invite"><Suspense><Invite /></Suspense></SignInGate>;
}
