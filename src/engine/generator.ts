import { Difficulty, Grid } from "./grid";
import { grade, Technique } from "./grader";
import { Rng, shuffle } from "./rng";
import { hasUniqueSolution, randomFullGrid } from "./solver";

export interface Puzzle {
  givens: string;
  solution: string;
  difficulty: Difficulty;
  hardest: Technique | null;
  givensCount: number;
}

/**
 * Make one puzzle: random full grid, then remove clues in rotationally
 * symmetric pairs while the solution stays unique, then grade it.
 * `minGivens` stops removal early, which tends to give easier puzzles.
 */
export function generate(rng: Rng, minGivens = 22): Puzzle | null {
  const solution = randomFullGrid(rng);
  const g: Grid = solution.slice();
  let count = 81;
  for (const c of shuffle([...Array(41).keys()], rng)) {
    const pair = 80 - c;
    const removed = c === pair ? 1 : 2;
    if (count - removed < minGivens) continue;
    const a = g[c], b = g[pair];
    g[c] = 0; g[pair] = 0;
    if (hasUniqueSolution(g)) count -= removed;
    else { g[c] = a; g[pair] = b; }
  }
  const gr = grade(g);
  if (!gr.solved || !gr.difficulty) return null;
  return { givens: g.join(""), solution: solution.join(""), difficulty: gr.difficulty, hardest: gr.hardest, givensCount: count };
}

/** Typical givens range per level, used as a sanity check. */
export const GIVENS_RANGE: Record<Difficulty, [number, number]> = {
  easy: [32, 45], medium: [27, 38], hard: [23, 34], expert: [20, 30],
};

/** Keep generating until a puzzle of the wanted level comes out. */
export function generateFor(difficulty: Difficulty, rng: Rng, maxTries = 500): Puzzle | null {
  const floor = { easy: 34, medium: 28, hard: 24, expert: 20 }[difficulty];
  for (let i = 0; i < maxTries; i++) {
    const p = generate(rng, floor + Math.floor(rng() * 3));
    if (p && p.difficulty === difficulty) return p;
  }
  return null;
}
