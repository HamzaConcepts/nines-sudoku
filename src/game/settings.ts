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
  palette: "lively" | "classic";
  largeDigits: boolean;
  sound: boolean;
  haptics: boolean;
  keepAwake: boolean;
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
      palette: "lively",
      largeDigits: false,
      sound: true,
      haptics: true,
      keepAwake: true,
      set: (patch) => set(patch),
    }),
    {
      name: "nines-settings",
      version: 2,
      // v1: sound on by default, and the lively palette. v2: haptics and keep-awake.
      migrate: (old, version) => ({
        ...(old as object),
        ...(version < 1 ? { sound: true, palette: "lively" } : {}),
        haptics: true, keepAwake: true,
      }) as Settings,
    },
  ),
);
