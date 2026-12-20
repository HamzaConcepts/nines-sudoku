"use client";
import { useEffect, useState } from "react";
import { useSettings } from "@/game/settings";
import { disablePush, enablePush, pushSubscription, pushSupported } from "@/lib/push";
import { useSession } from "@/lib/session";

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <li>
      <label className="row" style={{ flex: 1, cursor: "pointer" }}>
        <span style={{ flex: 1 }}>{label}{hint && <span className="muted" style={{ display: "block", fontSize: 14 }}>{hint}</span>}</span>
        <input type="checkbox" role="switch" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
      </label>
    </li>
  );
}

export default function SettingsPage() {
  const st = useSettings();
  const [perm, setPerm] = useState<string>("default");
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushErr, setPushErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { profile } = useSession();
  useEffect(() => {
    if ("Notification" in window) setPerm(Notification.permission);
    if (pushSupported()) void pushSubscription().then((s) => setPushOn(Boolean(s)));
  }, []);
  const togglePush = async (on: boolean) => {
    setBusy(true); setPushErr("");
    try {
      if (on) { const ok = await enablePush(); setPushOn(ok); if (!ok) setPushErr("Notifications are blocked. Allow them for this site in your browser settings."); }
      else { await disablePush(); setPushOn(false); }
    } catch (e) { setPushErr((e as Error).message); }
    setBusy(false);
    if ("Notification" in window) setPerm(Notification.permission);
  };
  return (
    <main className="page">
      <h1>Settings</h1>
      <section className="stack">
        <p className="overline">Solo checking</p>
        <div className="seg" role="group" aria-label="Mistake limit">
          {([[3, "3 mistakes"], [1, "1 mistake"], [0, "Check at end"]] as const).map(([v, l]) => (
            <button key={v} aria-pressed={st.soloMistakes === v} onClick={() => st.set({ soloMistakes: v })}>{l}</button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 14 }}>With a limit, each digit is checked as you place it. Otherwise nothing is checked until the board is full.</p>
      </section>
      <section className="stack" style={{ gap: 0 }}>
        <p className="overline">Board</p>
        <ul className="list">
          <Toggle label="Auto-clean notes" hint="Placing a digit removes it from notes in the same row, column and box" value={st.autoClean} onChange={(v) => st.set({ autoClean: v })} />
          <Toggle label="Highlight row, column and box" value={st.highlightPeers} onChange={(v) => st.set({ highlightPeers: v })} />
          <Toggle label="Highlight same digit" value={st.highlightSame} onChange={(v) => st.set({ highlightSame: v })} />
          <Toggle label="Show clock" value={st.showClock} onChange={(v) => st.set({ showClock: v })} />
          <Toggle label="Larger digits" value={st.largeDigits} onChange={(v) => st.set({ largeDigits: v })} />
        </ul>
      </section>
      <section className="stack" style={{ gap: 0 }}>
        <p className="overline">Feedback</p>
        <ul className="list">
          <Toggle label="Sounds" hint="Short dings for moves, mistakes, finished rows, reactions and requests" value={st.sound} onChange={(v) => st.set({ sound: v })} />
          <Toggle label="Vibration" hint="A short buzz on a mistake, on phones that support it" value={st.haptics} onChange={(v) => st.set({ haptics: v })} />
          <Toggle label="Keep screen on during a game" value={st.keepAwake} onChange={(v) => st.set({ keepAwake: v })} />
        </ul>
      </section>
      <section className="stack">
        <p className="overline">Colours</p>
        <div className="seg" role="group" aria-label="Colours">
          {(["lively", "classic"] as const).map((pal) => (
            <button key={pal} aria-pressed={st.palette === pal} onClick={() => st.set({ palette: pal })} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <span className="swatch" aria-hidden>
                {(pal === "lively" ? ["#2563EB", "#FFD84D", "#B45309"] : ["#121212", "#FFDA5C", "#5A5A5A"]).map((c) => <i key={c} style={{ background: c }} />)}
              </span>
              {pal === "lively" ? "Lively" : "Classic"}
            </button>
          ))}
        </div>
      </section>
      <section className="stack">
        <p className="overline">Theme</p>
        <div className="seg" role="group" aria-label="Theme">
          {(["system", "light", "dark"] as const).map((t) => (
            <button key={t} aria-pressed={st.theme === t} onClick={() => st.set({ theme: t })}>{t === "system" ? "System" : t === "light" ? "Light" : "Dark"}</button>
          ))}
        </div>
      </section>
      <section className="stack">
        <p className="overline">Notifications</p>
        {!profile ? <p className="muted">Sign in to get friend and match requests as notifications.</p>
          : !pushSupported() ? <p className="muted">This browser can't receive notifications while Nines is closed. On iPhone, add Nines to your Home Screen first (Share, then Add to Home Screen), and open it from there.</p>
          : perm === "denied" ? <p className="muted">Blocked in your browser settings. Allow notifications for this site, then come back.</p>
          : (
            <ul className="list">
              <Toggle label="Requests when Nines is closed" hint="Friend requests and match invites, on this device. While Nines is open you get a toast and a ding instead."
                value={Boolean(pushOn)} onChange={(v) => { if (!busy) void togglePush(v); }} />
            </ul>
          )}
        {pushErr && <p className="error-text" role="alert">{pushErr}</p>}
      </section>
    </main>
  );
}
