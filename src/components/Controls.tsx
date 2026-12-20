"use client";
import s from "./Game.module.css";
import { EraseIcon, GridIcon, HintIcon, NotesIcon, SmileIcon, UndoIcon } from "./Icons";

export function NumberPad(p: { remaining: number[]; notesMode: boolean; onDigit: (d: number) => void; active?: number }) {
  return (
    <div className={s.pad} role="group" aria-label="Number pad">
      {Array.from({ length: 9 }, (_, i) => {
        const d = i + 1;
        const left = Math.max(0, p.remaining[d]);
        return (
          <button
            key={d}
            type="button"
            className={`${s.key} ${p.notesMode ? s.keyNotes : ""} ${p.active === d ? s.keyActive : ""}`}
            disabled={left === 0}
            onClick={() => p.onDigit(d)}
            aria-label={`${d}, ${left} left`}
          >
            {d}
            <span className={s.count} aria-hidden>{left}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface ToolBarProps {
  notesMode: boolean;
  onUndo: () => void;
  onErase: () => void;
  onNotes: () => void;
  onHint?: () => void;
  hintDisabled?: boolean;
  onAutoNotes?: () => void;
  /** Matches: opens the reactions. */
  onReact?: () => void;
  reactOpen?: boolean;
}

export function ToolBar(p: ToolBarProps) {
  const tools = 3 + (p.onHint ? 1 : 0) + (p.onAutoNotes ? 1 : 0) + (p.onReact ? 1 : 0);
  return (
    <div className={s.tools} style={{ ["--tool-count" as string]: tools }} role="toolbar" aria-label="Tools">
      <button type="button" className={s.tool} onClick={p.onUndo}><UndoIcon />Undo</button>
      <button type="button" className={s.tool} onClick={p.onErase}><EraseIcon />Erase</button>
      <button type="button" className={`${s.tool} ${s.toolToggle} ${p.notesMode ? s.toolOn : ""}`} aria-pressed={p.notesMode} onClick={p.onNotes}
        title={p.notesMode ? "Notes on: digits go in as notes" : "Notes off: digits go in as answers"}>
        <NotesIcon />
        <span className={s.toolLabel}><span className={s.toolLamp} aria-hidden />Notes</span>
      </button>
      {p.onAutoNotes && <button type="button" className={s.tool} onClick={p.onAutoNotes} title="Fill every empty cell with its possible digits"><GridIcon />Fill notes</button>}
      {p.onHint && <button type="button" className={s.tool} onClick={p.onHint} disabled={p.hintDisabled}><HintIcon />Hint</button>}
      {p.onReact && <button type="button" className={s.tool} onClick={p.onReact} aria-expanded={p.reactOpen}><SmileIcon />React</button>}
    </div>
  );
}

export function MistakeCounter(p: { mistakes: number; limit: number }) {
  if (!p.limit) return null;
  return (
    <span className={s.mistakes} aria-label={`Mistakes ${p.mistakes} of ${p.limit}`}>
      Mistakes
      <span className={s.strikes} aria-hidden>
        {Array.from({ length: p.limit }, (_, i) => <span key={i} className={`${s.strike} ${i < p.mistakes ? s.strikeOn : ""}`}>✕</span>)}
      </span>
    </span>
  );
}

export function formatTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function Clock(p: { ms: number; limitMs?: number; className?: string }) {
  const shown = p.limitMs ? p.limitMs - p.ms : p.ms;
  const warn = p.limitMs ? shown <= 60_000 : false;
  return (
    <span className={`${s.clock} ${warn ? s.clockWarn : ""} ${p.className ?? ""}`} role="timer" aria-live="off">
      {formatTime(shown)}
    </span>
  );
}
