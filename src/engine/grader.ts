import { ALL, bit, CELL_UNITS, digitsOf, Grid, PEERS, popcount, UNITS, Difficulty, boxOf, rowOf, colOf } from "./grid";

export type Technique =
  | "naked_single" | "hidden_single"
  | "pointing" | "box_line" | "naked_pair"
  | "hidden_pair" | "naked_triple" | "hidden_triple" | "x_wing"
  | "swordfish" | "xy_wing" | "simple_coloring";

export const TECHNIQUE_LEVEL: Record<Technique, 1 | 2 | 3 | 4> = {
  naked_single: 1, hidden_single: 1,
  pointing: 2, box_line: 2, naked_pair: 2,
  hidden_pair: 3, naked_triple: 3, hidden_triple: 3, x_wing: 3,
  swordfish: 4, xy_wing: 4, simple_coloring: 4,
};

export const TECHNIQUE_NAME: Record<Technique, string> = {
  naked_single: "Only one digit fits this cell",
  hidden_single: "Hidden single",
  pointing: "Pointing pair",
  box_line: "Box-line reduction",
  naked_pair: "Naked pair",
  hidden_pair: "Hidden pair",
  naked_triple: "Naked triple",
  hidden_triple: "Hidden triple",
  x_wing: "X-Wing",
  swordfish: "Swordfish",
  xy_wing: "XY-Wing",
  simple_coloring: "Simple chain",
};

export const LEVEL_DIFFICULTY: Difficulty[] = ["easy", "easy", "medium", "hard", "expert"];

export interface Step {
  technique: Technique;
  place?: { cell: number; digit: number };
  eliminate: { cell: number; digit: number }[];
  /** Cells that make the deduction, for highlighting. */
  focus: number[];
  /** Unit index (0-26) the deduction is about, if any. */
  unit?: number;
}

export class GradeState {
  values: Grid;
  cands: number[];
  constructor(g: Grid) {
    this.values = g.slice();
    this.cands = new Array(81).fill(0);
    for (let c = 0; c < 81; c++) {
      if (g[c]) continue;
      let m = ALL;
      for (const p of PEERS[c]) if (g[p]) m &= ~bit(g[p]);
      this.cands[c] = m;
    }
  }
  place(c: number, d: number) {
    this.values[c] = d;
    this.cands[c] = 0;
    for (const p of PEERS[c]) this.cands[p] &= ~bit(d);
  }
  apply(s: Step) {
    if (s.place) this.place(s.place.cell, s.place.digit);
    for (const e of s.eliminate) this.cands[e.cell] &= ~bit(e.digit);
  }
  solved() { return this.values.every((v) => v > 0); }
  /** Broken state: an empty cell with no candidates. */
  broken() { return this.values.some((v, c) => !v && !this.cands[c]); }
}

const sees = (a: number, b: number) =>
  a !== b && (rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));

function cellsWith(st: GradeState, unit: number, d: number) {
  return UNITS[unit].filter((c) => st.cands[c] & bit(d));
}

function* combos<T>(arr: T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) { yield acc.slice(); return; }
  for (let i = start; i < arr.length; i++) {
    acc.push(arr[i]);
    yield* combos(arr, k, i + 1, acc);
    acc.pop();
  }
}

function nakedSingle(st: GradeState): Step | null {
  for (let c = 0; c < 81; c++) {
    if (!st.values[c] && popcount(st.cands[c]) === 1) {
      return { technique: "naked_single", place: { cell: c, digit: digitsOf(st.cands[c])[0] }, eliminate: [], focus: [c] };
    }
  }
  return null;
}

function hiddenSingle(st: GradeState): Step | null {
  // Boxes first: that is how people scan.
  for (const u of [...Array(9).keys()].map((i) => 18 + i).concat([...Array(18).keys()])) {
    for (let d = 1; d <= 9; d++) {
      const cs = cellsWith(st, u, d);
      if (cs.length === 1) return { technique: "hidden_single", place: { cell: cs[0], digit: d }, eliminate: [], focus: cs, unit: u };
    }
  }
  return null;
}

function pointing(st: GradeState): Step | null {
  for (let b = 0; b < 9; b++) {
    const u = 18 + b;
    for (let d = 1; d <= 9; d++) {
      const cs = cellsWith(st, u, d);
      if (cs.length < 2 || cs.length > 3) continue;
      for (const line of [rowOf, colOf]) {
        if (cs.every((c) => line(c) === line(cs[0]))) {
          const lineUnit = line === rowOf ? rowOf(cs[0]) : 9 + colOf(cs[0]);
          const elim = UNITS[lineUnit].filter((c) => boxOf(c) !== b && st.cands[c] & bit(d)).map((cell) => ({ cell, digit: d }));
          if (elim.length) return { technique: "pointing", eliminate: elim, focus: cs, unit: u };
        }
      }
    }
  }
  return null;
}

function boxLine(st: GradeState): Step | null {
  for (let u = 0; u < 18; u++) {
    for (let d = 1; d <= 9; d++) {
      const cs = cellsWith(st, u, d);
      if (cs.length < 2 || cs.length > 3) continue;
      const b = boxOf(cs[0]);
      if (!cs.every((c) => boxOf(c) === b)) continue;
      const elim = UNITS[18 + b].filter((c) => !UNITS[u].includes(c) && st.cands[c] & bit(d)).map((cell) => ({ cell, digit: d }));
      if (elim.length) return { technique: "box_line", eliminate: elim, focus: cs, unit: u };
    }
  }
  return null;
}

function nakedSubset(st: GradeState, k: number, technique: Technique): Step | null {
  for (let u = 0; u < 27; u++) {
    const empties = UNITS[u].filter((c) => !st.values[c] && popcount(st.cands[c]) <= k);
    for (const set of combos(empties, k)) {
      let m = 0;
      for (const c of set) m |= st.cands[c];
      if (popcount(m) !== k) continue;
      const elim: Step["eliminate"] = [];
      for (const c of UNITS[u]) {
        if (set.includes(c) || st.values[c]) continue;
        for (const d of digitsOf(st.cands[c] & m)) elim.push({ cell: c, digit: d });
      }
      if (elim.length) return { technique, eliminate: elim, focus: set, unit: u };
    }
  }
  return null;
}

function hiddenSubset(st: GradeState, k: number, technique: Technique): Step | null {
  for (let u = 0; u < 27; u++) {
    const digits = [];
    for (let d = 1; d <= 9; d++) {
      const n = cellsWith(st, u, d).length;
      if (n >= 2 && n <= k) digits.push(d);
    }
    for (const ds of combos(digits, k)) {
      const cells = new Set<number>();
      for (const d of ds) for (const c of cellsWith(st, u, d)) cells.add(c);
      if (cells.size !== k) continue;
      const keep = ds.reduce((m, d) => m | bit(d), 0);
      const elim: Step["eliminate"] = [];
      for (const c of cells) for (const d of digitsOf(st.cands[c] & ~keep)) elim.push({ cell: c, digit: d });
      if (elim.length) return { technique, eliminate: elim, focus: [...cells], unit: u };
    }
  }
  return null;
}

function fish(st: GradeState, k: number, technique: Technique): Step | null {
  for (let d = 1; d <= 9; d++) {
    for (const rowsBase of [true, false]) {
      const base = rowsBase ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [9, 10, 11, 12, 13, 14, 15, 16, 17];
      const lineOf = rowsBase ? colOf : rowOf;
      const candidates = base.filter((u) => { const n = cellsWith(st, u, d).length; return n >= 2 && n <= k; });
      for (const set of combos(candidates, k)) {
        const cover = new Set<number>();
        const cells: number[] = [];
        for (const u of set) for (const c of cellsWith(st, u, d)) { cover.add(lineOf(c)); cells.push(c); }
        if (cover.size !== k) continue;
        const elim: Step["eliminate"] = [];
        for (const line of cover) {
          const unit = rowsBase ? 9 + line : line;
          for (const c of UNITS[unit]) if (!set.includes(rowsBase ? rowOf(c) : 9 + colOf(c)) && st.cands[c] & bit(d)) elim.push({ cell: c, digit: d });
        }
        if (elim.length) return { technique, eliminate: elim, focus: cells };
      }
    }
  }
  return null;
}

function xyWing(st: GradeState): Step | null {
  const bivalue = [];
  for (let c = 0; c < 81; c++) if (!st.values[c] && popcount(st.cands[c]) === 2) bivalue.push(c);
  for (const pivot of bivalue) {
    const [x, y] = digitsOf(st.cands[pivot]);
    const wings = bivalue.filter((c) => sees(c, pivot) && c !== pivot);
    for (const a of wings) {
      if (!(st.cands[a] & bit(x)) || st.cands[a] & bit(y)) continue;
      const z = digitsOf(st.cands[a] & ~bit(x))[0];
      for (const b of wings) {
        if (b === a || st.cands[b] !== (bit(y) | bit(z))) continue;
        const elim: Step["eliminate"] = [];
        for (let c = 0; c < 81; c++) {
          if (c === a || c === b || c === pivot) continue;
          if (st.cands[c] & bit(z) && sees(c, a) && sees(c, b)) elim.push({ cell: c, digit: z });
        }
        if (elim.length) return { technique: "xy_wing", eliminate: elim, focus: [pivot, a, b] };
      }
    }
  }
  return null;
}

function simpleColoring(st: GradeState): Step | null {
  for (let d = 1; d <= 9; d++) {
    const adj = new Map<number, number[]>();
    for (let u = 0; u < 27; u++) {
      const cs = cellsWith(st, u, d);
      if (cs.length !== 2) continue;
      const [a, b] = cs;
      adj.set(a, [...(adj.get(a) ?? []), b]);
      adj.set(b, [...(adj.get(b) ?? []), a]);
    }
    const color = new Map<number, number>();
    for (const start of adj.keys()) {
      if (color.has(start)) continue;
      const comp: number[] = [];
      const stack = [start];
      color.set(start, 0);
      while (stack.length) {
        const c = stack.pop()!;
        comp.push(c);
        for (const n of adj.get(c) ?? []) if (!color.has(n)) { color.set(n, 1 - color.get(c)!); stack.push(n); }
      }
      if (comp.length < 4) continue;
      // Color wrap: two cells of one colour see each other, so that colour is false.
      for (const col of [0, 1]) {
        const same = comp.filter((c) => color.get(c) === col);
        if (same.some((a) => same.some((b) => sees(a, b)))) {
          return { technique: "simple_coloring", eliminate: same.map((cell) => ({ cell, digit: d })), focus: comp };
        }
      }
      // Color trap: a cell outside the chain that sees both colours cannot be d.
      const elim: Step["eliminate"] = [];
      for (let c = 0; c < 81; c++) {
        if (color.has(c) || !(st.cands[c] & bit(d))) continue;
        const seen = new Set(comp.filter((x) => sees(c, x)).map((x) => color.get(x)));
        if (seen.size === 2) elim.push({ cell: c, digit: d });
      }
      if (elim.length) return { technique: "simple_coloring", eliminate: elim, focus: comp };
    }
  }
  return null;
}

const STRATEGIES: ((st: GradeState) => Step | null)[] = [
  nakedSingle, hiddenSingle,
  pointing, boxLine, (s) => nakedSubset(s, 2, "naked_pair"),
  (s) => hiddenSubset(s, 2, "hidden_pair"), (s) => nakedSubset(s, 3, "naked_triple"),
  (s) => hiddenSubset(s, 3, "hidden_triple"), (s) => fish(s, 2, "x_wing"),
  (s) => fish(s, 3, "swordfish"), xyWing, simpleColoring,
];

export function nextStep(st: GradeState): Step | null {
  for (const f of STRATEGIES) {
    const s = f(st);
    if (s) return s;
  }
  return null;
}

export interface Grade {
  solved: boolean;
  level: number; // 1-4, or 5 if the grader got stuck
  difficulty: Difficulty | null;
  hardest: Technique | null;
}

/** Solve with human techniques only, easiest first, and report the hardest one needed. */
export function grade(g: Grid): Grade {
  const st = new GradeState(g);
  let level = 1;
  let hardest: Technique | null = null;
  while (!st.solved()) {
    const s = nextStep(st);
    if (!s || st.broken()) return { solved: false, level: 5, difficulty: null, hardest };
    const l = TECHNIQUE_LEVEL[s.technique];
    if (l >= level) { level = l; hardest = s.technique; }
    st.apply(s);
  }
  return { solved: true, level, difficulty: LEVEL_DIFFICULTY[level], hardest };
}

export interface Hint {
  cell: number;
  digit: number;
  technique: Technique;
  focus: number[];
  unit?: number;
}

/**
 * The easiest next placement from the given board. Elimination steps on the way
 * are applied silently, and the hint names the hardest technique used to reach it.
 * `board` must contain only correct digits.
 */
export function findHint(board: Grid, solution: Grid): Hint | null {
  const st = new GradeState(board);
  let hardest: Step | null = null;
  for (let i = 0; i < 200; i++) {
    const s = nextStep(st);
    if (!s) break;
    if (!hardest || TECHNIQUE_LEVEL[s.technique] > TECHNIQUE_LEVEL[hardest.technique]) hardest = s;
    if (s.place) {
      const tech = hardest!.technique;
      return { cell: s.place.cell, digit: s.place.digit, technique: TECHNIQUE_LEVEL[tech] > TECHNIQUE_LEVEL[s.technique] ? tech : s.technique, focus: s.focus, unit: s.unit };
    }
    st.apply(s);
  }
  // Fallback: reveal any empty cell from the solution.
  const c = board.findIndex((v) => !v);
  return c === -1 ? null : { cell: c, digit: solution[c], technique: "naked_single", focus: [c] };
}

export { CELL_UNITS };
