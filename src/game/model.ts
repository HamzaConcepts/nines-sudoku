import { bit, conflicts, PEERS } from "@/engine";

/** Per-cell status after the referee (local or server) has looked at it. */
export type CellCheck = "none" | "pending" | "correct" | "wrong";

export interface BoardState {
  givens: number[];
  values: number[];
  notes: number[]; // bitmask of candidate digits per cell
  check: CellCheck[];
  owner: (string | null)[]; // who placed each digit (co-op colouring)
  selected: number | null;
  notesMode: boolean;
  history: Snapshot[];
}

interface Snapshot {
  cells: { cell: number; value: number; notes: number; check: CellCheck; owner: string | null }[];
}

export function newBoard(givens: number[]): BoardState {
  return {
    givens: givens.slice(),
    values: givens.slice(),
    notes: new Array(81).fill(0),
    check: new Array(81).fill("none"),
    owner: new Array(81).fill(null),
    selected: null,
    notesMode: false,
    history: [],
  };
}

const snap = (s: BoardState, cells: number[]): Snapshot => ({
  cells: cells.map((cell) => ({ cell, value: s.values[cell], notes: s.notes[cell], check: s.check[cell], owner: s.owner[cell] })),
});

/** A cell the player may change: not a given and not locked by a correct check. */
export const editable = (s: BoardState, c: number, lockCorrect: boolean) =>
  !s.givens[c] && !(lockCorrect && s.check[c] === "correct");

export interface PlaceOptions {
  autoClean: boolean;
  lockCorrect: boolean;
  owner?: string | null;
}

/** Place a digit in the selected cell. Returns null when nothing changes. */
export function place(s: BoardState, digit: number, o: PlaceOptions): BoardState | null {
  const c = s.selected;
  if (c === null || !editable(s, c, o.lockCorrect)) return null;
  if (s.values[c] === digit) return null;
  const touched = [c];
  if (o.autoClean) for (const p of PEERS[c]) if (s.notes[p] & bit(digit)) touched.push(p);
  const next = clone(s);
  next.history = [...s.history, snap(s, touched)];
  next.values[c] = digit;
  next.notes[c] = 0;
  next.check[c] = "none";
  next.owner[c] = o.owner ?? null;
  if (o.autoClean) for (const p of touched.slice(1)) next.notes[p] &= ~bit(digit);
  return next;
}

export function toggleNote(s: BoardState, digit: number, lockCorrect: boolean): BoardState | null {
  const c = s.selected;
  if (c === null || !editable(s, c, lockCorrect) || s.values[c]) return null;
  const next = clone(s);
  next.history = [...s.history, snap(s, [c])];
  next.notes[c] ^= bit(digit);
  return next;
}

export function erase(s: BoardState, lockCorrect: boolean): BoardState | null {
  const c = s.selected;
  if (c === null || !editable(s, c, lockCorrect)) return null;
  if (!s.values[c] && !s.notes[c]) return null;
  const next = clone(s);
  next.history = [...s.history, snap(s, [c])];
  next.values[c] = 0;
  next.notes[c] = 0;
  next.check[c] = "none";
  next.owner[c] = null;
  return next;
}

export function undo(s: BoardState): { state: BoardState; cell: number } | null {
  const last = s.history[s.history.length - 1];
  if (!last) return null;
  const next = clone(s);
  next.history = s.history.slice(0, -1);
  for (const x of last.cells) {
    next.values[x.cell] = x.value;
    next.notes[x.cell] = x.notes;
    next.check[x.cell] = x.check;
    next.owner[x.cell] = x.owner;
  }
  next.selected = last.cells[0].cell;
  return { state: next, cell: last.cells[0].cell };
}

/** Fill every empty cell with all legal candidates. */
export function autoNotes(s: BoardState): BoardState {
  const next = clone(s);
  const empties = [];
  for (let c = 0; c < 81; c++) if (!s.values[c]) empties.push(c);
  next.history = [...s.history, snap(s, empties)];
  for (const c of empties) {
    let m = 0x3fe;
    for (const p of PEERS[c]) if (s.values[p]) m &= ~bit(s.values[p]);
    next.notes[c] = m;
  }
  return next;
}

export function setCheck(s: BoardState, cell: number, check: CellCheck): BoardState {
  const next = clone(s);
  next.check[cell] = check;
  return next;
}

/** Check every placed digit that has not been checked yet. Returns the same state when there are none. */
export function checkPlaced(s: BoardState, solution: number[]): BoardState {
  const unchecked = s.values.flatMap((v, c) => (v && !s.givens[c] && s.check[c] === "none" ? [c] : []));
  if (!unchecked.length) return s;
  const next = clone(s);
  for (const c of unchecked) next.check[c] = s.values[c] === solution[c] ? "correct" : "wrong";
  return next;
}

export function moveSelection(s: BoardState, dr: number, dc: number): number {
  const c = s.selected ?? 40;
  const r = (Math.floor(c / 9) + dr + 9) % 9;
  const col = ((c % 9) + dc + 9) % 9;
  return r * 9 + col;
}

/** How many of each digit are left to place (index 1-9). Counts only cells not marked wrong. */
export function remaining(s: BoardState): number[] {
  const left = new Array(10).fill(9);
  for (let c = 0; c < 81; c++) if (s.values[c] && s.check[c] !== "wrong") left[s.values[c]]--;
  return left;
}

export const conflictCells = (s: BoardState) => conflicts(s.values);

export const filledCount = (s: BoardState) => s.values.filter((v) => v).length;

function clone(s: BoardState): BoardState {
  return { ...s, values: s.values.slice(), notes: s.notes.slice(), check: s.check.slice(), owner: s.owner.slice() };
}
