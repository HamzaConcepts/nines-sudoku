/** Chaos mode: cards, effects and the numbers both the app and the server use. */

export type Card = "ink" | "frost" | "fog" | "lantern" | "spyglass" | "mirror";
export type Attack = "ink" | "frost" | "fog";
export type Family = "attack" | "boost" | "defence";

export const CARDS: Record<Card, { name: string; family: Family; desc: string; verb: string }> = {
  ink: { name: "Ink", family: "attack", desc: "Splat a box on a rival's board", verb: "throw Ink at" },
  frost: { name: "Frost", family: "attack", desc: "Freeze a rival's number pad", verb: "freeze" },
  fog: { name: "Fog", family: "attack", desc: "Hide a rival's notes", verb: "fog" },
  lantern: { name: "Lantern", family: "boost", desc: "Light where a digit can go", verb: "light" },
  spyglass: { name: "Spyglass", family: "boost", desc: "See everyone's cells left", verb: "look" },
  mirror: { name: "Mirror", family: "defence", desc: "Bounce the next attack back", verb: "raise" },
};
export const isAttack = (c: Card): c is Attack => CARDS[c].family === "attack";

export const METER = 9;
export const HAND = 2;
export const INK_WIPES = 3;
export const SPY_MS = 6000;
export const LANTERN_MS = 8000;

export interface Effect {
  id: number; kind: Attack; from: string; target: string; box: number;
  created_at: string; lands_at: string; ends_at: string; reflected: boolean;
}
export interface ChaosPlayer { user_id: string; cards: number; mirror_until: string | null }
export interface ChaosEvent { type: "thrown" | "bounced" | "mirror" | "spied" | "drew" | "kept" | "wipe" | "chip"; user_id?: string; effect?: number; by?: string; left?: number }
export interface ChaosPublic { now: string; effects: Effect[]; players: ChaosPlayer[]; event?: ChaosEvent }
export interface ChaosSelf { charge: number; hand: Card[]; offer: Card[]; mirror_until: string | null }

/** Digits a cell can still take, from the correct digits on your own board. */
export function candidates(values: number[], ok: (c: number) => boolean, cell: number): number[] {
  const used = new Set<number>();
  const r = Math.floor(cell / 9), c = cell % 9, br = r - (r % 3), bc = c - (c % 3);
  for (let j = 0; j < 9; j++) {
    for (const x of [r * 9 + j, j * 9 + c, (br + Math.floor(j / 3)) * 9 + bc + (j % 3)]) if (values[x] && ok(x)) used.add(values[x]);
  }
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !used.has(d));
}
export const boxOf = (cell: number) => Math.floor(cell / 27) * 3 + Math.floor((cell % 9) / 3);
export const boxCells = (b: number) => Array.from({ length: 9 }, (_, i) => (Math.floor(b / 3) * 3 + Math.floor(i / 3)) * 9 + (b % 3) * 3 + (i % 3));
