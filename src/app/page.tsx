"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Board } from "@/components/Board";
import { formatTime } from "@/components/Controls";
import { Difficulty, DIFFICULTIES } from "@/engine";
import { newBoard } from "@/game/model";
import { loadSolo, loadStats, SoloSave } from "@/game/solo";
import { LevelPicker } from "@/components/LevelPicker";
import { FriendsIcon, SoloIcon } from "@/components/Icons";
import { usePanel } from "@/lib/panel";
import { signInWithGoogle } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { supabaseConfigured } from "@/lib/supabase/client";
import { IncomingRequests } from "@/components/Requests";
import { ActiveMatches } from "@/components/ActiveMatches";
import { LEVELS } from "@/game/levels";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));
// A Brain Jog puzzle part-way through: givens in ink, a few of "your" digits in blue, one cell selected.
const SAMPLE_GIVENS = "326050400900000060170206000001043000700000003000190500000905028080000009009060754";
const SAMPLE_SOLUTION = "326859471958714362174236895691543287745682913832197546463975128587421639219368754";
function sampleBoard() {
  const b = newBoard([...SAMPLE_GIVENS].map(Number));
  for (const c of [3, 5, 8, 10, 11, 19, 20, 27, 31]) { b.values[c] = Number(SAMPLE_SOLUTION[c]); b.check[c] = "correct"; }
  b.selected = 22;
  return b;
}

function Home() {
  const router = useRouter();
  const params = useSearchParams();
  const { ready, user, profile } = useSession();
  const [resume, setResume] = useState<SoloSave | null>(null);
  const [level, setLevel] = useState<Difficulty>("easy");
  const [replace, setReplace] = useState(false);
  const [streak, setStreak] = useState(0);

  useEffect(() => {
    const s = loadSolo();
    if (s?.status === "playing") setResume(s);
    const last = localStorage.getItem("nines-level") as Difficulty | null;
    if (last && DIFFICULTIES.includes(last)) setLevel(last);
    const st = loadStats();
    setStreak(Math.max(0, ...Object.values(st).map((x) => x.streak)));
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
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <p className="overline">Sudoku with friends</p>
          <h1 style={{ maxWidth: "14ch" }}>Race them, solve together, or play alone.</h1>
        </div>
        <div style={{ maxWidth: 360, width: "100%", alignSelf: "center" }} aria-hidden>
          <Board state={sampleBoard()} onSelect={() => {}} highlightPeers colourOf={() => "var(--you)"} />
        </div>
        {params.get("signin") === "failed" && <p className="error-text">Sign-in did not finish. Try again.</p>}
        <div className="stack">
          <button className="btn btn-primary btn-block" onClick={() => signInWithGoogle()}>
            <GoogleMark /> Continue with Google
          </button>
          <div className="row" style={{ justifyContent: "center", gap: 8 }}>
            <Link className="btn btn-text" href={`/play?d=easy${resume ? "&resume=1" : ""}`}>Try a puzzle first</Link>
            <span className="muted" aria-hidden>·</span>
            <button type="button" className="btn btn-text" onClick={() => usePanel.getState().show("rules")}>How to play</button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <ActiveMatches />
      <IncomingRequests />
      {resume && (
        <div className="card tile">
          <div className="row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <p className="overline">Unfinished</p>
              <strong>{LEVEL[resume.difficulty]}</strong>
              <p className="muted tabular" style={{ fontSize: 14 }}>{formatTime(resume.elapsedMs)} played · {resume.board.values.filter((v) => v).length} of 81 filled</p>
            </div>
            <Link className="btn" href="/play?resume=1">Resume</Link>
          </div>
        </div>
      )}
      <section className="card tile">
        <div className="row tile-head">
          <span className="tile-icon" aria-hidden><SoloIcon /></span>
          <h2 style={{ flex: 1 }}>Solo</h2>
          {streak > 1 && <span className="chip" title="Wins in a row at one level">Streak {streak}</span>}
          <button type="button" className="help-btn" onClick={() => usePanel.getState().show("rules")} aria-label="How to play">?</button>
        </div>
        <LevelPicker value={level} onChange={pick} />
        {replace && resume && <p role="alert" style={{ fontSize: 14 }}>This replaces your unfinished {LEVEL[resume.difficulty]} game.</p>}
        <button className="btn btn-primary btn-block" onClick={start}>{replace ? "Start new puzzle anyway" : `Play ${LEVEL[level]}`}</button>
      </section>
      <section className="card tile">
        <div className="row tile-head">
          <span className="tile-icon" aria-hidden><FriendsIcon /></span>
          <h2 style={{ flex: 1 }}>With friends</h2>
          {profile && <Link className="btn" href="/invite">Choose friends</Link>}
        </div>
        <p className="muted phone-hide">Race on the same puzzle in Versus, or share one board in Co-op. Up to five players.</p>
        {profile ? null : supabaseConfigured ? (
          <button className="btn btn-block" onClick={() => signInWithGoogle("/invite")}>Sign in to play with friends</button>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Multiplayer needs Supabase. See the README to connect it.</p>
        )}
      </section>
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
