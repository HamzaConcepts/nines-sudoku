"use client";
import { useEffect } from "react";
import { useSettings } from "./settings";

/** A short vibration on phones that support it, when haptics are on. */
export function buzz(pattern: number | number[]) {
  if (typeof navigator === "undefined" || !("vibrate" in navigator)) return;
  if (!useSettings.getState().haptics) return;
  try { navigator.vibrate(pattern); } catch {}
}

/** Keep the screen on while a game is running, when the setting is on. */
export function useWakeLock(active: boolean) {
  const on = useSettings((s) => s.keepAwake);
  useEffect(() => {
    if (!active || !on || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const take = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const l = await navigator.wakeLock.request("screen");
        if (cancelled) void l.release(); else lock = l;
      } catch {}
    };
    void take();
    // The browser drops the lock when the tab is hidden; take it again on return.
    const onVis = () => { if (document.visibilityState === "visible" && (!lock || lock.released)) void take(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVis); void lock?.release().catch(() => {}); };
  }, [active, on]);
}

/** Share a result with the system share sheet, or copy it. Returns what happened. */
export async function shareText(text: string): Promise<"shared" | "copied" | "failed"> {
  try {
    if (navigator.share) { await navigator.share({ text }); return "shared"; }
  } catch (e) {
    if ((e as Error).name === "AbortError") return "failed";
  }
  try { await navigator.clipboard.writeText(text); return "copied"; } catch { return "failed"; }
}
