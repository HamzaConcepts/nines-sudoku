"use client";
import { create } from "zustand";

/** App-wide side panels opened from the header (settings, inbox, rules). */
export type PanelKind = "settings" | "inbox" | "rules";
export const usePanel = create<{ open: PanelKind | null; show: (k: PanelKind) => void; close: () => void }>()((set) => ({
  open: null,
  show: (k) => set({ open: k }),
  close: () => set({ open: null }),
}));
