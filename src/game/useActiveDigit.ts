"use client";
import { useEffect, useState } from "react";
import type { BoardState } from "./model";

/**
 * The digit to highlight on the board, its notes and the number pad.
 * A filled selected cell names it; otherwise it is the digit last pressed,
 * so it stays lit while you move to an empty cell or add notes.
 */
export function useActiveDigit(board: BoardState | null, enabled: boolean): [number, (d: number) => void] {
  const [pressed, setPressed] = useState(0);
  const sel = board?.selected ?? null;
  const selValue = board && sel !== null ? board.values[sel] : 0;
  // Selecting a filled cell makes its digit the one to remember.
  useEffect(() => { if (selValue) setPressed(selValue); }, [sel, selValue]);
  return [enabled ? selValue || pressed : 0, setPressed];
}
