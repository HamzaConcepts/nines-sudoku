import type { Difficulty } from "@/engine";

/** Playful names for each level, with the plain meaning alongside so nobody has to guess. */
export const LEVELS: Record<Difficulty, { name: string; plain: string; blurb: string }> = {
  snack: { name: "Snack Size", plain: "Super easy", blurb: "Only 18 blanks. Done before the kettle boils." },
  easy: { name: "Sunday Stroll", plain: "Easy", blurb: "Gentle. Every cell has an obvious next step." },
  medium: { name: "Brain Jog", plain: "Medium", blurb: "Needs a little scanning and some pencil marks." },
  hard: { name: "Sweaty Palms", plain: "Hard", blurb: "Pairs and pointing. Notes recommended." },
  expert: { name: "Galaxy Brain", plain: "Expert", blurb: "X-Wings, chains and patience." },
};

export const levelName = (d: string) => LEVELS[d as Difficulty]?.name ?? d;
