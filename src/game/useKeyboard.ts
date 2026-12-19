"use client";
import { useEffect, useRef } from "react";

export interface KeyHandlers {
  move: (dr: number, dc: number) => void;
  digit: (d: number, forceNote: boolean) => void;
  toggleNotes: () => void;
  erase: () => void;
  undo: () => void;
  pause?: () => void;
  help?: () => void;
}

const SHIFT_DIGITS: Record<string, number> = { "!": 1, "@": 2, "#": 3, $: 4, "%": 5, "^": 6, "&": 7, "*": 8, "(": 9 };

/** Desktop keyboard controls from the design doc. */
export function useKeyboard(h: KeyHandlers, enabled = true) {
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      const k = e.key;
      const h = ref.current;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); h.undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const code = e.code; // Shift+digit gives symbols on many layouts; use code.
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
      if (m) { e.preventDefault(); h.digit(Number(m[1]), e.shiftKey); return; }
      if (SHIFT_DIGITS[k]) { e.preventDefault(); h.digit(SHIFT_DIGITS[k], true); return; }
      switch (k) {
        case "ArrowUp": case "w": case "W": e.preventDefault(); h.move(-1, 0); break;
        case "ArrowDown": case "s": case "S": e.preventDefault(); h.move(1, 0); break;
        case "ArrowLeft": case "a": case "A": e.preventDefault(); h.move(0, -1); break;
        case "ArrowRight": case "d": case "D": e.preventDefault(); h.move(0, 1); break;
        case "n": case "N": case " ": e.preventDefault(); h.toggleNotes(); break;
        case "Backspace": case "Delete": e.preventDefault(); h.erase(); break;
        case "p": case "P": case "Escape": h.pause?.(); break;
        case "?": h.help?.(); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
