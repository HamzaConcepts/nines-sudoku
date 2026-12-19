"use client";
import pack from "@/data/puzzles.json";
import { Difficulty, transformPuzzle } from "@/engine";
import type { BoardState } from "./model";

export interface SoloSave {
  id: string;
  difficulty: Difficulty;
  puzzleIndex: number;
  seed: number;
  solution: string;
  board: Omit<BoardState, "history" | "selected">;
  elapsedMs: number;
  mistakes: number;
  hints: number;
  status: "playing" | "solved" | "failed" | "ended";
  unranked: boolean;
  startedAt: number;
}

export interface SoloResult {
  id: string;
  difficulty: Difficulty;
  elapsedMs: number;
  mistakes: number;
  hints: number;
  won: boolean;
  finishedAt: number;
}

export interface LevelStats { games: number; wins: number; bestMs: number | null; totalMs: number; streak: number; bestStreak: number }

const SAVE = "nines-solo";
const STATS = "nines-stats";
const UNSYNCED = "nines-unsynced";

export function newSolo(difficulty: Difficulty): { save: SoloSave; givens: number[] } {
  const list = (pack as Record<string, string[]>)[difficulty];
  const puzzleIndex = Math.floor(Math.random() * list.length);
  const seed = Math.floor(Math.random() * 2 ** 31);
  const raw = list[puzzleIndex];
  const t = transformPuzzle(raw.slice(0, 81), raw.slice(81), seed);
  const givens = [...t.givens].map(Number);
  const save: SoloSave = {
    id: crypto.randomUUID(),
    difficulty, puzzleIndex, seed, solution: t.solution,
    board: { givens, values: givens.slice(), notes: new Array(81).fill(0), check: new Array(81).fill("none"), owner: new Array(81).fill(null), notesMode: false },
    elapsedMs: 0, mistakes: 0, hints: 0, status: "playing", unranked: false, startedAt: Date.now(),
  };
  return { save, givens };
}

export function loadSolo(): SoloSave | null {
  try { return JSON.parse(localStorage.getItem(SAVE) ?? "null"); } catch { return null; }
}
export function storeSolo(s: SoloSave) { localStorage.setItem(SAVE, JSON.stringify(s)); }
export function clearSolo() { localStorage.removeItem(SAVE); }

export function loadStats(): Record<Difficulty, LevelStats> {
  const empty = (): LevelStats => ({ games: 0, wins: 0, bestMs: null, totalMs: 0, streak: 0, bestStreak: 0 });
  let s: Partial<Record<Difficulty, LevelStats>> = {};
  try { s = JSON.parse(localStorage.getItem(STATS) ?? "{}"); } catch {}
  return { snack: s.snack ?? empty(), easy: s.easy ?? empty(), medium: s.medium ?? empty(), hard: s.hard ?? empty(), expert: s.expert ?? empty() };
}

/** Record a finished game locally; returns whether it was a personal best. */
export function recordLocal(r: SoloResult): { best: boolean; stats: LevelStats } {
  const all = loadStats();
  const st = all[r.difficulty];
  st.games++;
  let best = false;
  if (r.won) {
    st.wins++;
    st.totalMs += r.elapsedMs;
    st.streak++;
    st.bestStreak = Math.max(st.bestStreak, st.streak);
    if (st.bestMs === null || r.elapsedMs < st.bestMs) { best = st.bestMs !== null; st.bestMs = r.elapsedMs; }
  } else st.streak = 0;
  localStorage.setItem(STATS, JSON.stringify(all));
  const pending: SoloResult[] = loadUnsynced();
  pending.push(r);
  localStorage.setItem(UNSYNCED, JSON.stringify(pending.slice(-50)));
  return { best, stats: st };
}

export function loadUnsynced(): SoloResult[] {
  try { return JSON.parse(localStorage.getItem(UNSYNCED) ?? "[]"); } catch { return []; }
}
export function clearUnsynced(ids: string[]) {
  localStorage.setItem(UNSYNCED, JSON.stringify(loadUnsynced().filter((r) => !ids.includes(r.id))));
}
