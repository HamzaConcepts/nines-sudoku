"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board } from "@/components/Board";
import { Clock, formatTime, MistakeCounter, NumberPad, ToolBar } from "@/components/Controls";
import s from "@/components/Game.module.css";
import { BackIcon, PauseIcon } from "@/components/Icons";
import { Difficulty, DIFFICULTIES, findHint, TECHNIQUE_NAME, UNITS, CELL_UNITS } from "@/engine";
import * as M from "@/game/model";
import { useSettings } from "@/game/settings";
import { clearSolo, LevelStats, loadSolo, newSolo, recordLocal, SoloSave, storeSolo } from "@/game/solo";
import { useKeyboard } from "@/game/useKeyboard";
import { sfx } from "@/game/sound";
import { syncSoloResults } from "@/lib/sync";

const LEVEL_NAME: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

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

  const playing = save?.status === "playing" && !paused && !notQuite;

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
  const limit = save?.unranked ? 0 : settings.soloMistakes;

  const finish = useCallback((sv: SoloSave, won: boolean, ms: number) => {
    const done: SoloSave = { ...sv, status: won ? "solved" : "failed", elapsedMs: ms };
    setSave(done);
    if (!sv.unranked) {
      const r = recordLocal({ id: sv.id, difficulty: sv.difficulty, elapsedMs: ms, mistakes: sv.mistakes, hints: sv.hints, won, finishedAt: Date.now() });
      setResult(r);
      void syncSoloResults();
    } else setResult(null);
    if (won) sfx.solved(); else sfx.lost();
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
    if (limit) {
      const ok = solution[cell] === digit;
      b = M.setCheck(b, cell, ok ? "correct" : "wrong");
      if (!ok) {
        sv = { ...sv, mistakes: sv.mistakes + 1 };
        setShake(null); requestAnimationFrame(() => setShake(cell));
        setAnnounce(`Mistake, ${sv.mistakes} of ${limit}`);
        if (sv.mistakes < limit) sfx.wrong();
        setSave(sv);
        setBoard(b);
        if (sv.mistakes >= limit) finish(sv, false, elapsed);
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
      if (!wrong.length) finish(sv, true, elapsed);
      // With checking on, wrong digits are already marked; only check-at-end needs the summary.
      else if (!limit) setNotQuite(wrong);
    }
  }, [save, limit, solution, finish, elapsed]);

  const onDigit = useCallback((d: number, forceNote = false) => {
    if (!board || !playing) return;
    setHint(null);
    if (board.notesMode || forceNote) {
      const n = M.toggleNote(board, d, Boolean(limit));
      if (n) { setBoard(n); sfx.note(); }
      return;
    }
    const n = M.place(board, d, { autoClean: settings.autoClean, lockCorrect: Boolean(limit) });
    if (n) afterPlace(n, board.selected!, d);
  }, [board, playing, limit, settings.autoClean, afterPlace]);

  const select = useCallback((c: number) => { if (playing) setBoard((b) => (b ? { ...b, selected: c } : b)); }, [playing]);
  const erase = () => { if (!board || !playing) return; const n = M.erase(board, Boolean(limit)); if (n) setBoard(n); };
  const undo = () => { if (!board || !playing) return; const r = M.undo(board); if (r) setBoard(r.state); };
  const toggleNotes = () => setBoard((b) => (b ? { ...b, notesMode: !b.notesMode } : b));
  const autoNotes = () => { if (board && playing) setBoard(M.autoNotes(board)); };

  const doHint = () => {
    if (!board || !save || !playing) return;
    if (hint) {
      // Second press places the digit.
      const n = M.place({ ...board, selected: hint.cell }, hint.digit, { autoClean: settings.autoClean, lockCorrect: Boolean(limit) });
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

  useKeyboard({
    move: (dr, dc) => setBoard((b) => (b ? { ...b, selected: M.moveSelection(b, dr, dc) } : b)),
    digit: (d, shift) => onDigit(d, shift),
    toggleNotes, erase, undo,
    pause: () => save?.status === "playing" && setPaused((p) => !p),
    help: () => setHelp((h) => !h),
  });

  if (!save || !board) return <main className={s.screen} />;

  const conflicts = M.conflictCells(board);
  const done = save.status !== "playing";
  const cover = paused ? (
    <>
      <h2>Paused</h2>
      <button className="btn btn-primary" onClick={() => setPaused(false)} autoFocus>Resume</button>
    </>
  ) : save.status === "failed" ? (
    <>
      <h2>Game over</h2>
      <p className="muted">You reached the mistake limit.</p>
      <button className="btn btn-primary" onClick={() => { setSave({ ...save, status: "playing", unranked: true }); }}>Keep going (unranked)</button>
      <button className="btn" onClick={() => router.push(`/play?d=${save.difficulty}&new=1`)}>New puzzle</button>
    </>
  ) : save.status === "solved" ? (
    <Results save={save} result={result} onNew={(d) => { window.location.href = `/play?d=${d}&new=1`; }} />
  ) : null;

  return (
    <main className={s.screen}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <Link href="/" className={s.iconBtn} aria-label="Back to home"><BackIcon /></Link>
          <span className={s.title}>{LEVEL_NAME[save.difficulty]}</span>
        </div>
        {settings.showClock ? <Clock ms={elapsed} className={s.topClock} /> : <span />}
        <div className={s.topRight}>
          {!done && (
            <button className={s.iconBtn} onClick={() => setPaused((p) => !p)} aria-label={paused ? "Resume" : "Pause"}><PauseIcon /></button>
          )}
        </div>
      </header>
      <div className={s.body}>
        <div className={s.boardCol}>
          <Board
            state={board}
            onSelect={select}
            highlightPeers={settings.highlightPeers}
            highlightSame={settings.highlightSame}
            conflicts={conflicts}
            colourOf={() => "var(--you)"}
            shakeCell={shake}
            sweepCells={sweep}
            hintCells={hint?.focus}
            largeDigits={settings.largeDigits}
            cover={paused || done ? cover : null}
          />
        </div>
        <div className={s.side}>
          {settings.showClock && <div className={s.sideClock}><Clock ms={elapsed} /></div>}
          <div className={s.meta}>
            <MistakeCounter mistakes={save.mistakes} limit={limit} />
            {save.unranked && <span className="muted">Unranked</span>}
            {save.hints > 0 && <span className="muted">Hints {save.hints}</span>}
          </div>
          {hint && <div className={s.banner} role="status">{hint.text}</div>}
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
          <ToolBar
            notesMode={board.notesMode}
            onUndo={undo}
            onErase={erase}
            onNotes={toggleNotes}
            onAutoNotes={autoNotes}
            onHint={doHint}
          />
          <NumberPad remaining={M.remaining(board)} notesMode={board.notesMode} onDigit={(d) => onDigit(d)} />
          {help && <KeyHelp onClose={() => setHelp(false)} />}
        </div>
      </div>
      <div className="sr-only" aria-live="polite">{announce}</div>
    </main>
  );
}

function Results({ save, result, onNew }: { save: SoloSave; result: { best: boolean; stats: LevelStats } | null; onNew: (d: Difficulty) => void }) {
  return (
    <>
      <p className="overline">{LEVEL_NAME[save.difficulty]}</p>
      <h1>Solved in {formatTime(save.elapsedMs)}</h1>
      <p className="muted">
        {save.mistakes} {save.mistakes === 1 ? "mistake" : "mistakes"} · {save.hints} {save.hints === 1 ? "hint" : "hints"}
        {result?.best ? " · Personal best" : ""}
        {result ? ` · Streak ${result.stats.streak}` : ""}
      </p>
      <button className="btn btn-primary" onClick={() => onNew(save.difficulty)} autoFocus>New puzzle</button>
      <Link className="btn btn-text" href="/">Home</Link>
    </>
  );
}

function KeyHelp({ onClose }: { onClose: () => void }) {
  const rows = [
    ["Arrows or W A S D", "Move"], ["1–9", "Place digit"], ["Shift + 1–9", "Toggle a note"],
    ["N or Space", "Notes mode"], ["Backspace", "Erase"], ["Ctrl/Cmd + Z", "Undo"], ["P or Esc", "Pause"], ["?", "This list"],
  ];
  return (
    <div className="card" role="dialog" aria-label="Keyboard shortcuts">
      <div className="row"><strong className="label">Keyboard</strong><span className="spacer" /><button className="btn btn-text" onClick={onClose}>Close</button></div>
      {rows.map(([k, v]) => <div key={k} className="row" style={{ fontSize: 14 }}><span className="tabular" style={{ minWidth: 150 }}>{k}</span><span className="muted">{v}</span></div>)}
    </div>
  );
}
