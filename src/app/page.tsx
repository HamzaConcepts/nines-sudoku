"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Board } from "@/components/Board";
import { formatTime } from "@/components/Controls";
import { Difficulty, DIFFICULTIES } from "@/engine";
import { newBoard } from "@/game/model";
import { loadSolo, SoloSave } from "@/game/solo";
import { signInWithGoogle } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { supabaseConfigured } from "@/lib/supabase/client";
import { IncomingRequests } from "@/components/Requests";
import { LEVELS } from "@/game/levels";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));
const SAMPLE = "530070000600195000098000060800060003400803001700020006060000280000419005000080079";

function Home() {
  const router = useRouter();
  const params = useSearchParams();
  const { ready, user, profile } = useSession();
  const [resume, setResume] = useState<SoloSave | null>(null);
  const [level, setLevel] = useState<Difficulty>("easy");
  const [replace, setReplace] = useState(false);

  useEffect(() => {
    const s = loadSolo();
    if (s?.status === "playing") setResume(s);
    const last = localStorage.getItem("nines-level") as Difficulty | null;
    if (last && DIFFICULTIES.includes(last)) setLevel(last);
  }, []);

  const pick = (d: Difficulty) => { setLevel(d); setReplace(false); localStorage.setItem("nines-level", d); };
  const start = () => {
    // Starting a new puzzle replaces the unfinished one, so ask once first.
    if (resume && !replace) { setReplace(true); return; }
    router.push(`/play?d=${level}&new=1`);
  };

  if (!ready) return <main className="page" />;

  if (!user && supabaseConfigured) {
    return (
      <main className="page" style={{ maxWidth: 480 }}>
        <div className="stack" style={{ gap: 8, marginTop: 16 }}>
          <h1>Nines</h1>
          <p className="muted">Sudoku with friends. Race them, solve together, or play alone.</p>
        </div>
        <div style={{ maxWidth: 360, width: "100%", alignSelf: "center" }} aria-hidden>
          <Board state={newBoard([...SAMPLE].map(Number))} onSelect={() => {}} />
        </div>
        {params.get("signin") === "failed" && <p className="error-text">Sign-in did not finish. Try again.</p>}
        <div className="stack">
          <button className="btn btn-primary btn-block" onClick={() => signInWithGoogle()}>
            <GoogleMark /> Continue with Google
          </button>
          <Link className="btn btn-text btn-block" href={`/play?d=easy${resume ? "&resume=1" : ""}`}>Play a puzzle first</Link>
          <Link className="btn btn-text btn-block" href="/rules">How to play</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <IncomingRequests />
      {resume && (
        <div className="card">
          <p className="overline">Unfinished</p>
          <div className="row">
            <div>
              <strong>{LEVEL[resume.difficulty]}</strong>
              <p className="muted" style={{ fontSize: 14 }}>{formatTime(resume.elapsedMs)} played · {resume.board.values.filter((v) => v).length} of 81 filled</p>
            </div>
            <span className="spacer" />
            <Link className="btn" href="/play?resume=1">Resume</Link>
          </div>
        </div>
      )}
      <section className="card" style={{ borderTop: `4px solid var(--lvl-${level})` }}>
        <h2>Play solo</h2>
        <p className="overline">Difficulty</p>
        <div className="seg seg-wrap" role="group" aria-label="Difficulty">
          {DIFFICULTIES.map((d) => (
            <button key={d} aria-pressed={level === d} onClick={() => pick(d)} style={{ ["--seg-on" as string]: `var(--lvl-${d})` }}>{LEVEL[d]}</button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 14 }} aria-live="polite"><strong style={{ color: "var(--ink)" }}>{LEVELS[level].plain}.</strong> {LEVELS[level].blurb}</p>
        {replace && resume && <p role="alert" style={{ fontSize: 14 }}>This replaces your unfinished {LEVEL[resume.difficulty]} game.</p>}
        <button className="btn btn-primary btn-block" onClick={start}>{replace ? "Start new puzzle anyway" : "Play solo"}</button>
      </section>
      <section className="card" style={{ borderTop: "4px solid var(--p2)" }}>
        <h2>Play with a friend</h2>
        <p className="muted">Race on the same puzzle in Versus, or share one board in Co-op.</p>
        {profile ? (
          <Link className="btn btn-primary btn-block" href="/invite" style={{ background: "var(--p2)", borderColor: "var(--p2)" }}>Play with a friend</Link>
        ) : supabaseConfigured ? (
          <button className="btn btn-block" onClick={() => signInWithGoogle("/invite")}>Sign in to play with friends</button>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Multiplayer needs Supabase. See the README to connect it.</p>
        )}
      </section>
      <p style={{ textAlign: "center" }}><Link className="btn btn-text" href="/rules">How to play and the rules</Link></p>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export default function Page() {
  return <Suspense><Home /></Suspense>;
}
