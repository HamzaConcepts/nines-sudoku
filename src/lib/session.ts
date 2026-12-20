"use client";
import { create } from "zustand";
import type { User } from "@supabase/supabase-js";

export interface Profile { id: string; username: string; badge_colour: number }
export type OnlineStatus = "online" | "in_game";

export interface Toast { id: string; text: string; action?: { label: string; href: string }; requestId?: string }

interface SessionState {
  ready: boolean;
  user: User | null;
  profile: Profile | null;
  online: Record<string, OnlineStatus>;
  inGame: boolean;
  toasts: Toast[];
  /** Bumped when a realtime event means lists should reload. */
  version: number;
  lobbyVersion: Record<string, number>;
  set: (p: Partial<SessionState>) => void;
  toast: (t: Toast) => void;
  dismiss: (id: string) => void;
  bump: () => void;
  bumpLobby: (id: string) => void;
}

export const useSession = create<SessionState>()((set) => ({
  ready: false,
  user: null,
  profile: null,
  online: {},
  inGame: false,
  toasts: [],
  version: 0,
  lobbyVersion: {},
  set: (p) => set(p),
  toast: (t) => {
    set((s) => ({ toasts: [...s.toasts.filter((x) => x.id !== t.id), t].slice(-3) }));
    // Match invites stay until answered; other notices fade after 8 seconds.
    if (!t.requestId) setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })), 8000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  bump: () => set((s) => ({ version: s.version + 1 })),
  bumpLobby: (id) => set((s) => ({ lobbyVersion: { ...s.lobbyVersion, [id]: (s.lobbyVersion[id] ?? 0) + 1 }, version: s.version + 1 })),
}));

export const badgeColour = (n: number | undefined) => `var(--badge-${n ?? 1})`;
export const PLAYER_COLOURS = ["var(--you)", "var(--p2)", "var(--p3)", "var(--p4)", "var(--p5)"];
