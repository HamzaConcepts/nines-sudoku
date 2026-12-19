/** Core Sudoku model. A grid is 81 numbers, row-major, 0 = empty. */
export type Grid = number[];
export type Difficulty = "snack" | "easy" | "medium" | "hard" | "expert";
export const DIFFICULTIES: Difficulty[] = ["snack", "easy", "medium", "hard", "expert"];
/** Blank cells in a "snack" puzzle: a near-complete grid for a quick, gentle game. */
export const SNACK_BLANKS = 18;

export const rowOf = (c: number) => Math.floor(c / 9);
export const colOf = (c: number) => c % 9;
export const boxOf = (c: number) => Math.floor(rowOf(c) / 3) * 3 + Math.floor(colOf(c) / 3);

/** 27 units: rows 0-8, columns 9-17, boxes 18-26. */
export const UNITS: number[][] = (() => {
  const u: number[][] = [];
  for (let r = 0; r < 9; r++) u.push(Array.from({ length: 9 }, (_, i) => r * 9 + i));
  for (let c = 0; c < 9; c++) u.push(Array.from({ length: 9 }, (_, i) => i * 9 + c));
  for (let b = 0; b < 9; b++) {
    const r0 = Math.floor(b / 3) * 3, c0 = (b % 3) * 3;
    u.push(Array.from({ length: 9 }, (_, i) => (r0 + Math.floor(i / 3)) * 9 + c0 + (i % 3)));
  }
  return u;
})();

/** Units each cell belongs to: [row, col, box]. */
export const CELL_UNITS: number[][] = Array.from({ length: 81 }, (_, c) => [rowOf(c), 9 + colOf(c), 18 + boxOf(c)]);

/** The 20 peers of each cell. */
export const PEERS: number[][] = Array.from({ length: 81 }, (_, c) => {
  const s = new Set<number>();
  for (const u of CELL_UNITS[c]) for (const p of UNITS[u]) if (p !== c) s.add(p);
  return [...s];
});

export const ALL = 0x3fe; // bits 1..9
export const bit = (d: number) => 1 << d;
export const popcount = (m: number) => {
  let n = 0;
  while (m) { m &= m - 1; n++; }
  return n;
};
export const digitsOf = (m: number) => {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (m & (1 << d)) out.push(d);
  return out;
};

export function parseGrid(s: string): Grid {
  if (s.length !== 81) throw new Error("grid must be 81 characters");
  return [...s].map((ch) => (ch === "." ? 0 : Number(ch)));
}
export const gridToString = (g: Grid) => g.join("");

/** Legal candidates for a cell given the digits currently on the grid. */
export function candidatesAt(g: Grid, c: number): number {
  if (g[c]) return 0;
  let m = ALL;
  for (const p of PEERS[c]) if (g[p]) m &= ~bit(g[p]);
  return m;
}

/** Cells whose digit also appears in a peer (rule conflicts, not solution checks). */
export function conflicts(g: Grid): Set<number> {
  const out = new Set<number>();
  for (let c = 0; c < 81; c++) {
    if (!g[c]) continue;
    for (const p of PEERS[c]) if (g[p] === g[c]) { out.add(c); out.add(p); }
  }
  return out;
}

export function isComplete(g: Grid): boolean {
  return g.every((v) => v > 0) && conflicts(g).size === 0;
}
