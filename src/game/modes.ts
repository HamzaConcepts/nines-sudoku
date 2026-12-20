/** The name a match or request goes by. Chaos is stored as versus with chaos = true. */
export function modeName(r: { mode: string; interactive?: boolean | null; chaos?: boolean | null }): string {
  if (r.mode === "coop") return "Co-op";
  if (r.chaos) return "Chaos";
  return r.interactive ? "Interactive versus" : "Versus";
}
