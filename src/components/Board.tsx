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
  const ghostAt = new Map<number, string>();
  for (const g of p.ghosts ?? []) if (!ghostAt.has(g.box)) ghostAt.set(g.box, g.colour);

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
              if (c === sel) cls.push(s.selected);
              else if (focus && v === focus) cls.push(s.same);
              else if (sel !== null && p.highlightPeers !== false && (rowOf(c) === rowOf(sel) || colOf(c) === colOf(sel) || boxOf(c) === boxOf(sel))) cls.push(s.peer);
              if (state.givens[c]) cls.push(s.given);
              if (state.check[c] === "wrong") cls.push(s.wrong);
              if (state.check[c] === "pending") cls.push(s.pending);
              if (p.conflicts?.has(c) && !state.givens[c]) cls.push(s.conflict);
              if (p.shakeCell === c) cls.push(s.shake);
              if (p.sweepCells?.has(c)) cls.push(s.sweep);
              if (p.hintCells?.has(c)) cls.push(s.hint);
              const colour = !state.givens[c] && v && state.check[c] !== "wrong" ? p.colourOf?.(state.owner[c]) : undefined;
              const cur = cursorAt.get(c);
              const ghost = ghostAt.get(boxOf(c));
              if (ghost) cls.push(s.ghost);
              const style: Record<string, string> = {};
              if (colour) style.color = colour;
              if (ghost) style["--ghost"] = ghost;
              return (
                <button
                  key={c}
                  type="button"
                  role="gridcell"
                  tabIndex={c === (sel ?? 0) ? 0 : -1}
                  aria-selected={c === sel}
                  aria-label={describe(state, c)}
                  className={cls.join(" ")}
                  style={colour || ghost ? style : undefined}
                  onPointerDown={(e) => { e.preventDefault(); p.onSelect(c); }}
                  onClick={() => p.onSelect(c)}
                  data-cell={c}
                >
                  {v ? <span className={s.digit}>{v}</span> : state.notes[c] ? (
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
        {p.cover && <div className={s.cover}>{p.cover}</div>}
      </div>
    </div>
  );
});
