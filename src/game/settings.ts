"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Settings {
  soloMistakes: 0 | 1 | 3; // 0 = off: nothing checked until the board is full
  autoClean: boolean;
  highlightPeers: boolean;
  highlightSame: boolean;
  showClock: boolean;
  theme: "system" | "light" | "dark";
  largeDigits: boolean;
  sound: boolean;
  set: (patch: Partial<Omit<Settings, "set">>) => void;
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      soloMistakes: 3,
      autoClean: true,
      highlightPeers: true,
      highlightSame: true,
      showClock: true,
      theme: "system",
      largeDigits: false,
      sound: false,
      set: (patch) => set(patch),
    }),
    { name: "nines-settings" },
  ),
);
