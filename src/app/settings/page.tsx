"use client";
import { useEffect, useState } from "react";
import { useSettings } from "@/game/settings";

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <li>
      <label className="row" style={{ flex: 1, cursor: "pointer" }}>
        <span style={{ flex: 1 }}>{label}{hint && <span className="muted" style={{ display: "block", fontSize: 14 }}>{hint}</span>}</span>
        <input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, accentColor: "var(--ink)" }} />
      </label>
    </li>
  );
}

export default function SettingsPage() {
  const st = useSettings();
  const [perm, setPerm] = useState<string>("default");
  useEffect(() => { if ("Notification" in window) setPerm(Notification.permission); }, []);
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
      <ul className="list">
        <Toggle label="Auto-clean notes" hint="Placing a digit removes it from notes in the same row, column and box" value={st.autoClean} onChange={(v) => st.set({ autoClean: v })} />
        <Toggle label="Highlight row, column and box" value={st.highlightPeers} onChange={(v) => st.set({ highlightPeers: v })} />
        <Toggle label="Highlight same digit" value={st.highlightSame} onChange={(v) => st.set({ highlightSame: v })} />
        <Toggle label="Show clock" value={st.showClock} onChange={(v) => st.set({ showClock: v })} />
        <Toggle label="Larger digits" value={st.largeDigits} onChange={(v) => st.set({ largeDigits: v })} />
        <Toggle label="Sounds" hint="Short dings for moves, mistakes, finished rows, reactions and requests" value={st.sound} onChange={(v) => st.set({ sound: v })} />
      </ul>
      <section className="stack">
        <p className="overline">Colours</p>
        <div className="seg" role="group" aria-label="Colours">
          <button aria-pressed={st.palette === "lively"} onClick={() => st.set({ palette: "lively" })}>Lively</button>
          <button aria-pressed={st.palette === "classic"} onClick={() => st.set({ palette: "classic" })}>Classic</button>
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
        {perm === "granted" ? <p className="muted">On. You'll get a notification for match requests while the app is in the background.</p>
          : perm === "denied" ? <p className="muted">Blocked in your browser settings.</p>
          : <button className="btn" onClick={async () => setPerm(await Notification.requestPermission())}>Turn on notifications</button>}
      </section>
    </main>
  );
}
