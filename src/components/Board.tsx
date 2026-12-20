"use client";
import { memo, ReactNode } from "react";
import { bit, boxOf, colOf, rowOf } from "@/engine";
import type { BoardState } from "@/game/model";
import s from "./Board.module.css";

export interface Cursor { cell: number; colour: string; initial: string }

export interface BoardProps {
  state: BoardState;
  onSelect: (cell: number) => void;
  highlightPeers?: boolean;
  highlightSame?: boolean;
  /** The digit last pressed on the pad or keyboard; highlighted on the board and in notes. */
  activeDigit?: number;
  conflicts?: Set<number>;
  colourOf?: (owner: string | null) => string | undefined;
  cursors?: Cursor[];
  shakeCell?: number | null;
  sweepCells?: Set<number>;
  hintCells?: Set<number>;
  /** Cells filled in for the player after giving up: shown quieter than their own digits. */
  revealCells?: Set<number>;
  cover?: ReactNode;
  largeDigits?: boolean;
  /** Interactive versus: a faint tint on the box (0-8) each opponent is working in. */
  ghosts?: { box: number; colour: string }[];
  /** Chaos: an opponent's fog blurs your notes. */
  fogNotes?: boolean;
}

function describe(state: BoardState, c: number): string {
  const pos = `Row ${rowOf(c) + 1}, column ${colOf(c) + 1}`;
  const v = state.values[c];
  if (state.givens[c]) return `${pos}, given ${v}`;
  if (v) return `${pos}, ${v}${state.check[c] === "wrong" ? ", wrong" : ""}`;
  const notes = [];
  for (let d = 1; d <= 9; d++) if (state.notes[c] & bit(d)) notes.push(d);
  return `${pos}, empty${notes.length ? `, notes ${notes.join(", ")}` : ""}`;
}

export const Board = memo(function Board(p: BoardProps) {
  const { state } = p;
  const sel = state.selected;
  // A filled selected cell names the digit; otherwise the last digit pressed does.
  const focus = p.highlightSame === false ? 0 : (sel !== null && state.values[sel]) || p.activeDigit || 0;
  const cursorAt = new Map((p.cursors ?? []).map((x) => [x.cell, x]));
  const ripple = (p.sweepCells?.size ?? 0) === 81;

  return (
    <div className={`${s.wrap} ${p.fogNotes ? s.fog : ""}`} style={{ ["--digit-scale" as string]: p.largeDigits ? 0.68 : 0.58 }}>
      <div className={s.board} role="grid" aria-label="Sudoku board" aria-rowcount={9} aria-colcount={9}>
        {Array.from({ length: 9 }, (_, r) => (
          <div role="row" key={r} style={{ display: "contents" }}>
            {Array.from({ length: 9 }, (_, col) => {
              const c = r * 9 + col;
              const v = state.values[c];
              const cls = [s.cell];
              if (col % 3 === 2 && col < 8) cls.push(s.colBox);
              if (col === 8) cls.push(s.lastCol);
              if (r % 3 === 2 && r < 8) cls.push(s.rowBox);
              if (r === 8) cls.push(s.lastRow);
              const peer = sel !== null && c !== sel && p.highlightPeers !== false && (rowOf(c) === rowOf(sel) || colOf(c) === colOf(sel) || boxOf(c) === boxOf(sel));
              const same = !!focus && v === focus;
              // The selected cell's row, column and box keep one even fill; a matching digit
              // inside them is marked on the digit itself so the box never looks patchy.
              if (c === sel) cls.push(s.selected);
              else if (peer) cls.push(s.peer, ...(same ? [s.samePeer] : []));
              else if (same) cls.push(s.same);
              if (state.givens[c]) cls.push(s.given);
              if (state.check[c] === "wrong") cls.push(s.wrong);
              if (state.check[c] === "pending") cls.push(s.pending);
              if (p.conflicts?.has(c) && !state.givens[c] && state.check[c] !== "wrong") cls.push(s.conflict);
              if (p.shakeCell === c) cls.push(s.shake);
              if (p.sweepCells?.has(c)) cls.push(ripple ? s.ripple : s.sweep);
              if (p.hintCells?.has(c)) cls.push(s.hint);
              if (p.revealCells?.has(c)) cls.push(s.revealed);
              const colour = !state.givens[c] && v && state.check[c] !== "wrong" && !p.revealCells?.has(c) ? p.colourOf?.(state.owner[c]) : undefined;
              const cur = cursorAt.get(c);
              const style: Record<string, string> = {};
              if (colour) style.color = colour;
              // Solved: the sweep ripples out box by box.
              if (ripple) style.animationDelay = `${boxOf(c) * 45 + (c % 3) * 15}ms`;
              return (
                <button
                  key={c}
                  type="button"
                  role="gridcell"
                  tabIndex={c === (sel ?? 0) ? 0 : -1}
                  aria-selected={c === sel}
                  aria-label={describe(state, c)}
                  className={cls.join(" ")}
                  style={colour || ripple ? style : undefined}
                  onPointerDown={(e) => { e.preventDefault(); p.onSelect(c); }}
                  onClick={() => p.onSelect(c)}
                  data-cell={c}
                >
                  {v ? <span key={v} className={s.digit}>{v}</span> : state.notes[c] ? (
                    <span className={s.notes} aria-hidden>
                      {Array.from({ length: 9 }, (_, i) => {
                        const has = (state.notes[c] & bit(i + 1)) !== 0;
                        return <span key={i} className={has && focus === i + 1 ? s.noteOn : undefined}>{has ? i + 1 : ""}</span>;
                      })}
                    </span>
                  ) : null}
                  {cur && (
                    <span className={s.cursor} style={{ borderColor: cur.colour }} aria-hidden>
                      <span className={s.cursorTag} style={{ background: cur.colour }}>{cur.initial}</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
        {(p.ghosts ?? []).map((g) => (
          <span key={g.colour} className={s.ghostBox} aria-hidden
            style={{ left: `${(g.box % 3) * 100 / 3}%`, top: `${Math.floor(g.box / 3) * 100 / 3}%`, borderColor: g.colour }} />
        ))}
        {p.cover && <div className={s.cover}>{p.cover}</div>}
      </div>
    </div>
  );
});
