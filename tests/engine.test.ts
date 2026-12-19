import { describe, expect, it } from "vitest";
import {
  bit, conflicts, countSolutions, findHint, generate, generateFor, grade, GradeState, isComplete,
  mulberry32, nextStep, parseGrid, solve, transformPuzzle, hasUniqueSolution, DIFFICULTIES, SNACK_BLANKS,
} from "@/engine";

const EASY = "530070000600195000098000060800060003400803001700020006060000280000419005000080079";
const EASY_SOL = "534678912672195348198342567859761423426853791713924856961537284287419635345286179";

describe("solver", () => {
  it("solves a known puzzle", () => {
    expect(solve(parseGrid(EASY))!.join("")).toBe(EASY_SOL);
  });
  it("counts up to two solutions", () => {
    expect(countSolutions(parseGrid(EASY))).toBe(1);
    expect(countSolutions(new Array(81).fill(0))).toBe(2);
  });
  it("finds conflicts", () => {
    const g = parseGrid(EASY);
    g[1] = 5;
    expect(conflicts(g).has(0)).toBe(true);
    expect(isComplete(parseGrid(EASY_SOL))).toBe(true);
  });
});

describe("grader", () => {
  it("grades a classic easy puzzle as easy", () => {
    expect(grade(parseGrid(EASY)).difficulty).toBe("easy");
  });
  it("never makes a deduction that contradicts the solution", () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 40; i++) {
      const p = generate(rng, 20 + (i % 10));
      if (!p) continue;
      const sol = parseGrid(p.solution);
      const st = new GradeState(parseGrid(p.givens));
      for (let s = nextStep(st); s; s = nextStep(st)) {
        if (s.place) expect(s.place.digit).toBe(sol[s.place.cell]);
        for (const e of s.eliminate) expect(e.digit).not.toBe(sol[e.cell]);
        st.apply(s);
        for (let c = 0; c < 81; c++) if (!st.values[c]) expect(st.cands[c] & bit(sol[c])).toBeTruthy();
      }
    }
  });
});

describe("generator", () => {
  it("makes puzzles with exactly one solution and the asked grade", () => {
    const rng = mulberry32(42);
    for (const d of DIFFICULTIES) {
      const p = generateFor(d, rng, 2000)!;
      expect(p).not.toBeNull();
      expect(hasUniqueSolution(parseGrid(p.givens))).toBe(true);
      // Snack puzzles are graded easy (singles only); what makes them snacks is the 18 blanks.
      expect(grade(parseGrid(p.givens)).difficulty).toBe(d === "snack" ? "easy" : d);
      if (d === "snack") expect([...p.givens].filter((c) => c === "0").length).toBe(SNACK_BLANKS);
      expect(solve(parseGrid(p.givens))!.join("")).toBe(p.solution);
    }
  });
});

describe("transforms", () => {
  it("keep a valid, unique puzzle and are reproducible", () => {
    for (let seed = 1; seed < 30; seed++) {
      const t = transformPuzzle(EASY, EASY_SOL, seed);
      expect(isComplete(parseGrid(t.solution))).toBe(true);
      expect(solve(parseGrid(t.givens))!.join("")).toBe(t.solution);
      expect(transformPuzzle(EASY, EASY_SOL, seed)).toEqual(t);
    }
  });
});

describe("hints", () => {
  it("gives a correct placement", () => {
    const h = findHint(parseGrid(EASY), parseGrid(EASY_SOL))!;
    expect(EASY_SOL[h.cell]).toBe(String(h.digit));
    expect(EASY[h.cell]).toBe("0");
  });
});
