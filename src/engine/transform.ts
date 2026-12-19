import { Grid } from "./grid";
import { mulberry32, shuffle } from "./rng";

/**
 * A validity-preserving remap of a puzzle: digit relabel, row/column shuffles
 * within bands and stacks, band and stack shuffles, optional transpose.
 * The same seed always gives the same result, so both versus players get
 * an identical board.
 */
export interface Transform {
  digits: number[]; // digits[d] = new digit for d (index 0 unused)
  rows: number[]; // new row r takes old row rows[r]
  cols: number[];
  transpose: boolean;
}

export function makeTransform(seed: number): Transform {
  const rng = mulberry32(seed);
  const digits = [0, ...shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng)];
  const lines = () => shuffle([0, 1, 2], rng).flatMap((band) => shuffle([0, 1, 2], rng).map((i) => band * 3 + i));
  const rows = lines();
  const cols = lines();
  return { digits, rows, cols, transpose: rng() < 0.5 };
}

export function applyTransform(g: Grid, t: Transform): Grid {
  const out = new Array(81).fill(0);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const src = t.rows[r] * 9 + t.cols[c];
      const dst = t.transpose ? c * 9 + r : r * 9 + c;
      out[dst] = g[src] ? t.digits[g[src]] : 0;
    }
  }
  return out;
}

export function transformPuzzle(givens: string, solution: string, seed: number) {
  const t = makeTransform(seed);
  const toGrid = (s: string) => [...s].map(Number);
  return {
    givens: applyTransform(toGrid(givens), t).join(""),
    solution: applyTransform(toGrid(solution), t).join(""),
  };
}
