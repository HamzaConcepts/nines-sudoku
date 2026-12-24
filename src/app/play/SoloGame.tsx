"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board } from "@/components/Board";
import { Clock, formatTime, MistakeCounter, NumberPad, ToolBar } from "@/components/Controls";
import s from "@/components/Game.module.css";
import { BackIcon, MoreIcon, PauseIcon } from "@/components/Icons";
import { Sheet } from "@/components/Sheet";
import { Difficulty, DIFFICULTIES, findHint, TECHNIQUE_NAME, UNITS, CELL_UNITS } from "@/engine";
import * as M from "@/game/model";
import { useSettings } from "@/game/settings";
import { clearSolo, LevelStats, loadSolo, newSolo, recordLocal, SoloSave, storeSolo } from "@/game/solo";
import { useKeyboard } from "@/game/useKeyboard";
import { useActiveDigit } from "@/game/useActiveDigit";
import { sfx } from "@/game/sound";
import { syncSoloResults } from "@/lib/sync";
import { buzz, shareText, useWakeLock } from "@/game/qol";
import { signInWithGoogle } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { supabaseConfigured } from "@/lib/supabase/client";
import { LEVELS } from "@/game/levels";
import { usePanel } from "@/lib/panel";

const LEVEL_NAME: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

export default function SoloGame() {
  const router = useRouter();
  const params = useSearchParams();
  const settings = useSettings();
  const [save, setSave] = useState<SoloSave | null>(null);
  const [board, setBoard] = useState<M.BoardState | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [shake, setShake] = useState<number | null>(null);
  const [sweep, setSweep] = useState<Set<number>>(new Set());
  const [hint, setHint] = useState<{ cell: number; digit: number; text: string; focus: Set<number> } | null>(null);
  const [notQuite, setNotQuite] = useState<number[] | null>(null);
  const [result, setResult] = useState<{ best: boolean; stats: LevelStats } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [help, setHelp] = useState(false);
  const [sheet, setSheet] = useState<null | "menu" | "restart" | "end">(null);
  const [revealed, setRevealed] = useState<Set<number> | null>(null);
  const lastTick = useRef<number>(0);

  // Start or resume.
  useEffect(() => {
    const wanted = params.get("d") as Difficulty | null;
    const existing = loadSolo();
    let sv: SoloSave;
    if (existing && existing.status === "playing" && (!wanted || params.get("resume") || wanted === existing.difficulty && !params.get("new"))) {
      sv = existing;
    } else {
      sv = newSolo(DIFFICULTIES.includes(wanted as Difficulty) ? (wanted as Difficulty) : "easy").save;
    }
    setSave(sv);
    setBoard({ ...sv.board, selected: null, history: [] });
    setElapsed(sv.elapsedMs);
    storeSolo(sv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playing = save?.status === "playing" && !paused && !notQuite && !sheet;
  useWakeLock(save?.status === "playing" && !paused);

  // Clock: counts only while visible and not paused.
  useEffect(() => {
    if (!playing) return;
    lastTick.current = performance.now();
    const id = setInterval(() => {
      if (document.hidden) { lastTick.current = performance.now(); return; }
      const now = performance.now();
      const delta = now - lastTick.current;
      lastTick.current = now;
      setElapsed((e) => e + delta);
    }, 250);
    const onVis = () => { if (document.hidden) setPaused(true); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [playing]);

  // Persist progress.
  useEffect(() => {
    if (!save || !board) return;
    const { history: _h, selected: _s, ...rest } = board;
    storeSolo({ ...save, board: rest, elapsedMs: elapsed });
  }, [board, save, elapsed]);

  const solution = useMemo(() => (save ? [...save.solution].map(Number) : []), [save]);
  // "Check at end" turns checking off. "Keep going" only lifts the limit: digits are still checked.
  const checking = settings.soloMistakes > 0;
  const limit = save?.unranked ? 0 : settings.soloMistakes;

  // An unranked game can hold digits that were placed while checking was off; mark those too.
  useEffect(() => {
    if (checking && save?.unranked && save.status === "playing") setBoard((b) => b && M.checkPlaced(b, solution));
  }, [checking, save, board, solution]);

  const finish = useCallback((sv: SoloSave, won: boolean, ms: number, gaveUp = false) => {
    const done: SoloSave = { ...sv, status: won ? "solved" : gaveUp ? "ended" : "failed", elapsedMs: ms };
    setSave(done);
    if (!sv.unranked) {
      const r = recordLocal({ id: sv.id, difficulty: sv.difficulty, elapsedMs: ms, mistakes: sv.mistakes, hints: sv.hints, won, finishedAt: Date.now() });
      setResult(r);
      void syncSoloResults();
    } else setResult(null);
    if (won) { sfx.solved(); buzz([30, 60, 30]); } else if (!gaveUp) { sfx.lost(); buzz(200); }
    if (won) {
      setSweep(new Set(Array.from({ length: 81 }, (_, i) => i)));
      setAnnounce(`Solved in ${formatTime(ms)}`);
    }
    clearSolo();
  }, []);

  const afterPlace = useCallback((next: M.BoardState, cell: number, digit: number) => {
    if (!save) return;
    let sv = save;
    let b = next;
    if (checking) {
      const ok = solution[cell] === digit;
      b = M.setCheck(b, cell, ok ? "correct" : "wrong");
      if (!ok) {
        sv = { ...sv, mistakes: sv.mistakes + 1 };
        setShake(null); requestAnimationFrame(() => setShake(cell));
        setAnnounce(limit ? `Mistake, ${sv.mistakes} of ${limit}` : "Mistake");
        if (!limit || sv.mistakes < limit) { sfx.wrong(); buzz(80); }
        setSave(sv);
        setBoard(b);
        if (limit && sv.mistakes >= limit) finish(sv, false, elapsed);
        return;
      }
      setAnnounce(`${digit} placed, correct`);
      // Completed units sweep.
      const swept = new Set<number>();
      for (const u of CELL_UNITS[cell]) if (UNITS[u].every((c) => b.values[c] === solution[c])) UNITS[u].forEach((c) => swept.add(c));
      if (swept.size) { setSweep(new Set()); requestAnimationFrame(() => setSweep(swept)); }
      if (!b.values.every((v, i) => v === solution[i])) (swept.size ? sfx.unit : sfx.correct)();
    } else sfx.tap();
    setBoard(b);
    if (b.values.every((v) => v)) {
      const wrong = b.values.map((v, i) => (v !== solution[i] ? i : -1)).filter((i) => i >= 0);
      if (!wrong.length) { setBoard({ ...b, selected: null }); finish(sv, true, elapsed); }
      // With checking on, wrong digits are already marked; only check-at-end needs the summary.
      else if (!checking) setNotQuite(wrong);
    }
  }, [save, checking, limit, solution, finish, elapsed]);

  const [activeDigit, pressDigit] = useActiveDigit(board, settings.highlightSame);

  const onDigit = useCallback((d: number, forceNote = false) => {
    if (board && playing) pressDigit(d);
    if (!board || !playing) return;
    setHint(null);
    if (board.notesMode || forceNote) {
      const n = M.toggleNote(board, d, checking);
      if (n) { setBoard(n); sfx.note(); }
      return;
    }
    const n = M.place(board, d, { autoClean: settings.autoClean, lockCorrect: checking });
    if (n) afterPlace(n, board.selected!, d);
  }, [board, playing, checking, settings.autoClean, afterPlace]);

  const select = useCallback((c: number) => { if (playing) setBoard((b) => (b ? { ...b, selected: c } : b)); }, [playing]);
  const erase = () => { if (!board || !playing) return; const n = M.erase(board, checking); if (n) setBoard(n); };
  const undo = () => { if (!board || !playing) return; const r = M.undo(board); if (r) setBoard(r.state); };
  const toggleNotes = () => setBoard((b) => (b ? { ...b, notesMode: !b.notesMode } : b));
  const autoNotes = () => { if (board && playing) setBoard(M.autoNotes(board)); };

  const doHint = () => {
    if (!board || !save || !playing) return;
    if (hint) {
      // Second press places the digit.
      const n = M.place({ ...board, selected: hint.cell }, hint.digit, { autoClean: settings.autoClean, lockCorrect: checking });
      setHint(null);
      if (n) afterPlace(n, hint.cell, hint.digit);
      return;
    }
    const correctOnly = board.values.map((v, i) => (v === solution[i] ? v : 0));
    const h = findHint(correctOnly, solution);
    if (!h) return;
    setSave({ ...save, hints: save.hints + 1 });
    setElapsed((e) => e + 30_000);
    const text = `${TECHNIQUE_NAME[h.technique]}${h.unit !== undefined ? (h.unit < 9 ? " in this row" : h.unit < 18 ? " in this column" : " in this box") : ""}. Press Hint again to place it.`;
    setHint({ cell: h.cell, digit: h.digit, text, focus: new Set(h.unit !== undefined ? UNITS[h.unit] : h.focus) });
    setBoard({ ...board, selected: h.cell });
    setAnnounce(text);
  };

  /** Clear every digit and note the player entered. Time, mistakes and hints stay. */
  const restart = () => {
    if (!board) return;
    setBoard({ ...M.newBoard(board.givens), notesMode: board.notesMode });
    setHint(null); setNotQuite(null); setSheet(null); setPaused(false);
    setAnnounce("Puzzle restarted");
  };

  /** Give up: show the solution and end the game. Counts as a loss for the streak. */
  const endGame = () => {
    if (!board || !save) return;
    const shown = reveal();
    finish(save, false, elapsed, true);
    setAnnounce(`Game ended. ${shown} cells revealed.`);
  };

  /** Fill every wrong or empty cell with the solution and highlight them. */
  const reveal = () => {
    if (!board) return 0;
    const shown = new Set<number>();
    const values = board.values.slice();
    const check = board.check.slice();
    for (let c = 0; c < 81; c++) {
      if (board.givens[c]) continue;
      if (values[c] !== solution[c]) { shown.add(c); values[c] = solution[c]; check[c] = "none"; }
      else check[c] = "correct";
    }
    setBoard({ ...board, values, check, notes: new Array(81).fill(0), selected: null });
    setRevealed(shown);
    setHint(null); setNotQuite(null); setSheet(null); setPaused(false);
    return shown.size;
  };

  useKeyboard({
    move: (dr, dc) => setBoard((b) => (b ? { ...b, selected: M.moveSelection(b, dr, dc) } : b)),
    digit: (d, shift) => onDigit(d, shift),
    toggleNotes, erase, undo,
    pause: () => save?.status === "playing" && setPaused((p) => !p),
    help: () => setHelp((h) => !h),
  }, !sheet);

  if (!save || !board) return <main className={s.screen} />;

  const conflicts = M.conflictCells(board);
  const done = save.status !== "playing";
  const cover = paused ? (
    <>
      <h2>Paused</h2>
      <button className="btn btn-primary" onClick={() => setPaused(false)} autoFocus>Resume</button>
      <button className="btn" onClick={() => setSheet("restart")}>Restart puzzle</button>
      <button className="btn btn-text" onClick={() => setSheet("end")}>End game</button>
    </>
  ) : save.status === "failed" ? (
    <>
      <h2>Game over</h2>
      <p className="muted">You reached the mistake limit.</p>
      <button className="btn btn-primary" onClick={() => { setSave({ ...save, status: "playing", unranked: true }); }}>Keep going (unranked)</button>
      <button className="btn" onClick={() => { window.location.href = `/play?d=${save.difficulty}&new=1`; }}>New puzzle</button>
      <button className="btn btn-text" onClick={() => { reveal(); setSave({ ...save, status: "ended" }); }}>Show solution</button>
    </>
  ) : null;
  const solved = save.status === "solved";
  // After giving up, the solved board stays visible with a small summary below it.
  const ended = save.status === "ended";

  return (
    <main className={s.screen}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <Link href="/" className={s.iconBtn} aria-label="Back to home"><BackIcon /></Link>
          <span className={s.title}>{LEVEL_NAME[save.difficulty]}</span>
          <span className="sr-only">, {LEVELS[save.difficulty].plain}</span>
        </div>
        {settings.showClock ? <Clock ms={elapsed} className={s.topClock} /> : <span />}
        <div className={s.topRight}>
          {!done && (
            <button className={s.iconBtn} onClick={() => setPaused((p) => !p)} aria-label={paused ? "Resume" : "Pause"}><PauseIcon /></button>
          )}
          <button className={s.iconBtn} onClick={() => setSheet("menu")} aria-label="Game menu" aria-haspopup="dialog"><MoreIcon /></button>
        </div>
      </header>
      <div className={s.body}>
        <div className={s.boardCol}>
          <Board
            state={board}
            onSelect={select}
            highlightPeers={settings.highlightPeers}
            highlightSame={settings.highlightSame}
            activeDigit={activeDigit}
            conflicts={conflicts}
            colourOf={() => "var(--you)"}
            shakeCell={shake}
            sweepCells={sweep}
            largeDigits={settings.largeDigits}
            hintCells={hint?.focus}
            revealCells={revealed ?? undefined}
            cover={paused || save.status === "failed" ? cover : null}
          />
        </div>
        <div className={s.side}>
          {solved ? <Results save={save} result={result} onNew={(d) => { window.location.href = `/play?d=${d}&new=1`; }} /> : <>
          <div className={s.meta}>
            <MistakeCounter mistakes={save.mistakes} limit={limit} />
            {save.unranked && <span className="muted">Unranked</span>}
            {save.hints > 0 && <span className="muted">Hints {save.hints}</span>}
          </div>
          {hint && <div className={s.banner} role="status">{hint.text}</div>}
          {ended && (
            <div className={s.banner} role="status">
              Game ended. The {revealed?.size ?? 0} highlighted {revealed?.size === 1 ? "cell was" : "cells were"} filled in for you.{" "}
              <button className="btn btn-text" onClick={() => { window.location.href = `/play?d=${save.difficulty}&new=1`; }}>New puzzle</button>
            </div>
          )}
          {notQuite && (
            <div className={s.banner} role="alert">
              Not quite: {notQuite.length} {notQuite.length === 1 ? "cell is" : "cells are"} wrong.{" "}
              <button className="btn btn-text" onClick={() => {
                let b = board;
                for (const c of notQuite) b = M.setCheck(b, c, "wrong");
                setBoard(b); setNotQuite(null);
              }}>Show them</button>
              <button className="btn btn-text" onClick={() => setNotQuite(null)}>Keep looking</button>
            </div>
          )}
          {!done && (
            <div className={s.controls}>
              <ToolBar
                notesMode={board.notesMode}
                onUndo={undo}
                onErase={erase}
                onNotes={toggleNotes}
                onAutoNotes={autoNotes}
                onHint={doHint}
              />
              <NumberPad active={activeDigit} remaining={M.remaining(board)} notesMode={board.notesMode} onDigit={(d) => onDigit(d)} />
            </div>
          )}
          {help && <KeyHelp onClose={() => setHelp(false)} />}
          </>}
        </div>
      </div>
      {sheet === "menu" && (
        <Sheet label="Game menu" onClose={() => setSheet(null)}>
          <h2>{LEVEL_NAME[save.difficulty]}</h2>
          {!done && <button className="btn btn-block" onClick={() => setSheet("restart")}>Restart puzzle</button>}
          {!done && <button className="btn btn-block btn-danger" onClick={() => setSheet("end")}>End game and show solution</button>}
          <button className="btn btn-block" onClick={() => { window.location.href = `/play?d=${save.difficulty}&new=1`; }}>New puzzle</button>
          <button className="btn btn-block" onClick={() => { setSheet(null); usePanel.getState().show("rules"); }}>How to play</button>
          <button className="btn btn-block" onClick={() => { setSheet(null); setHelp(true); }}>Keyboard shortcuts</button>
          <button className="btn btn-text btn-block" onClick={() => setSheet(null)}>Close</button>
        </Sheet>
      )}
      {sheet === "restart" && (
        <Sheet label="Restart puzzle" onClose={() => setSheet(null)}>
          <h2>Restart this puzzle?</h2>
          <p className="muted">Clears your digits and notes. The clock, mistakes and hints stay as they are.</p>
          <button className="btn btn-primary btn-block" onClick={() => setSheet(null)}>Keep my progress</button>
          <button className="btn btn-danger btn-block" onClick={restart}>Restart</button>
        </Sheet>
      )}
      {sheet === "end" && (
        <Sheet label="End game" onClose={() => setSheet(null)}>
          <h2>End this game?</h2>
          <p className="muted">{save.unranked ? "The solution will be shown." : "The solution will be shown, and it counts as a loss, so your streak resets."}</p>
          <button className="btn btn-primary btn-block" onClick={() => setSheet(null)}>Keep playing</button>
          <button className="btn btn-danger btn-block" onClick={endGame}>End game</button>
        </Sheet>
      )}
      <div className="sr-only" aria-live="polite">{announce}</div>
    </main>
  );
}

function Results({ save, result, onNew }: { save: SoloSave; result: { best: boolean; stats: LevelStats } | null; onNew: (d: Difficulty) => void }) {
  const { ready, user } = useSession();
  const [shared, setShared] = useState("");
  const guest = ready && !user && supabaseConfigured;
  const share = async () => {
    const text = `Nines · ${LEVEL_NAME[save.difficulty]} · solved in ${formatTime(save.elapsedMs)} · ${save.mistakes} ${save.mistakes === 1 ? "mistake" : "mistakes"}${save.hints ? ` · ${save.hints} ${save.hints === 1 ? "hint" : "hints"}` : ""}`;
    const r = await shareText(text);
    setShared(r === "copied" ? "Copied" : r === "shared" ? "Shared" : "");
  };
  return (
    <div className={s.results} role="status">
      <div>
        <p className="overline">{LEVEL_NAME[save.difficulty]} · Solved</p>
        <h1>{result?.best ? "A new best!" : pick(save.id, CHEERS)}</h1>
      </div>
      <div className={s.resultStats}>
        <div><strong>{formatTime(save.elapsedMs)}</strong><span>Time</span></div>
        <div><strong>{save.mistakes}</strong><span>{save.mistakes === 1 ? "Mistake" : "Mistakes"}</span></div>
        <div><strong>{result ? result.stats.streak : save.hints}</strong><span>{result ? "Streak" : save.hints === 1 ? "Hint" : "Hints"}</span></div>
      </div>
      {guest && result && (
        <div className="card stack" style={{ gap: 8 }}>
          <strong>Save your streak</strong>
          <p className="muted" style={{ fontSize: 14 }}>Sign in to keep your {result.stats.streak > 1 ? `${result.stats.streak}-game streak` : "results"} and play with friends. Games you played here come with you.</p>
          <button className="btn btn-primary" onClick={() => signInWithGoogle("/")}>Continue with Google</button>
        </div>
      )}
      <button className={`btn btn-block ${guest ? "" : "btn-primary"}`} onClick={() => onNew(save.difficulty)}>New {LEVEL_NAME[save.difficulty]} puzzle</button>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn" style={{ flex: 1 }} onClick={share} aria-live="polite">{shared || "Share result"}</button>
        <Link className="btn" style={{ flex: 1 }} href="/">Home</Link>
      </div>
    </div>
  );
}

const CHEERS = ["Nicely done.", "Solved!", "Clean finish.", "That's the one.", "All nine, everywhere."];
/** A stable pick per game, so a re-render doesn't change the headline. */
function pick(seed: string, list: string[]) {
  let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return list[Math.abs(h) % list.length];
}

function KeyHelp({ onClose }: { onClose: () => void }) {
  const rows = [
    ["Arrows or W A S D", "Move"], ["1–9", "Place digit"], ["Shift + 1–9", "Toggle a note"],
    ["N or Space", "Notes mode"], ["Backspace", "Erase"], ["Ctrl/Cmd + Z", "Undo"], ["P or Esc", "Pause"], ["?", "This list"],
  ];
  return (
    <div className="card" role="dialog" aria-label="Keyboard shortcuts">
      <div className="row"><strong className="label">Keyboard</strong><span className="spacer" /><button className="btn btn-text" onClick={onClose}>Close</button></div>
      {rows.map(([k, v]) => <div key={k} className="row" style={{ fontSize: 14 }}><span style={{ minWidth: 150, display: "inline-flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>{k.split(" or ").map((x, i) => <span key={x}>{i > 0 && <span className="muted">or </span>}<kbd>{x}</kbd></span>)}</span><span className="muted">{v}</span></div>)}
    </div>
  );
}
