import { ALL, bit, Grid, PEERS } from "./grid";
import { Rng, shuffle } from "./rng";

/**
 * Backtracking solver with bitmasks and minimum-remaining-values ordering.
 * Counts solutions up to `limit` (2 is enough to prove uniqueness).
 */
export function countSolutions(g: Grid, limit = 2, rng?: Rng, out?: Grid[]): number {
  const grid = g.slice();
  const cands = new Array<number>(81);
  for (let c = 0; c < 81; c++) {
    if (grid[c]) continue;
    let m = ALL;
    for (const p of PEERS[c]) if (grid[p]) m &= ~bit(grid[p]);
    cands[c] = m;
  }
  for (let c = 0; c < 81; c++) {
    if (grid[c]) for (const p of PEERS[c]) if (grid[p] === grid[c]) return 0;
  }
  let count = 0;

  const search = (): boolean => {
    let best = -1, bestN = 10;
    for (let c = 0; c < 81; c++) {
      if (grid[c]) continue;
      let m = ALL;
      for (const p of PEERS[c]) if (grid[p]) m &= ~bit(grid[p]);
      cands[c] = m;
      let n = 0, x = m;
      while (x) { x &= x - 1; n++; }
      if (n < bestN) { best = c; bestN = n; if (n <= 1) break; }
    }
    if (best === -1) {
      count++;
      if (out && out.length === 0) out.push(grid.slice());
      return count >= limit;
    }
    if (bestN === 0) return false;
    let digits: number[] = [];
    for (let d = 1; d <= 9; d++) if (cands[best] & bit(d)) digits.push(d);
    if (rng) digits = shuffle(digits, rng);
    for (const d of digits) {
      grid[best] = d;
      if (search()) return true;
    }
    grid[best] = 0;
    return false;
  };
  search();
  return count;
}

export function solve(g: Grid): Grid | null {
  const out: Grid[] = [];
  return countSolutions(g, 1, undefined, out) ? out[0] : null;
}

export function hasUniqueSolution(g: Grid): boolean {
  return countSolutions(g, 2) === 1;
}

/** A random full valid grid. */
export function randomFullGrid(rng: Rng): Grid {
  const out: Grid[] = [];
  countSolutions(new Array(81).fill(0), 1, rng, out);
  return out[0];
}
