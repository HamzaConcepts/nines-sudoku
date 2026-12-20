"use client";
import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { errorText } from "@/lib/errors";
import { Profile } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";

export function UsernameForm({ initial, initialColour = 1, submitLabel, onDone }: {
  initial?: string; initialColour?: number; submitLabel: string; onDone: (p: Profile) => void;
}) {
  const [name, setName] = useState(initial ?? "");
  const [colour, setColour] = useState(initialColour);
  const [status, setStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clean = name.trim().toLowerCase();

  useEffect(() => {
    if (!clean || clean === initial) { setStatus("idle"); return; }
    if (!/^[a-z0-9_]{3,20}$/.test(clean)) { setStatus("invalid"); return; }
    setStatus("checking");
    const t = setTimeout(async () => {
      const { data } = await supabaseBrowser().rpc("username_available", { name: clean });
      setStatus(data ? "available" : "taken");
    }, 300);
    return () => clearTimeout(t);
  }, [clean, initial]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    const { data, error } = await supabaseBrowser().rpc("claim_username", { name: clean, colour });
    setBusy(false);
    if (error) { setError(errorText(error)); return; }
    onDone(data as Profile);
  };

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 20 }}>
      <label className="stack" style={{ gap: 6 }}>
        <span className="label">Username</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20} aria-describedby="name-status" autoFocus />
        <span id="name-status" style={{ fontSize: 14, minHeight: 20 }} aria-live="polite"
          className={status === "available" ? "success-text" : status === "taken" || status === "invalid" ? "error-text" : "muted"}>
          {status === "checking" ? "Checking…" : status === "available" ? "Available" : status === "taken" ? "Taken" : status === "invalid" ? "3 to 20 letters, numbers or underscores" : "3 to 20 letters, numbers or underscores. Friends find you by it."}
        </span>
      </label>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
        <legend className="label" style={{ marginBottom: 8 }}>Badge colour</legend>
        <div className="row">
          {[1, 2, 3, 4, 5, 6].map((c) => (
            <button key={c} type="button" onClick={() => setColour(c)} aria-pressed={colour === c} aria-label={`Colour ${c}`}
              style={{ border: 0, background: "none", padding: 2, borderRadius: "50%", boxShadow: colour === c ? "0 0 0 2px var(--ink)" : "none", cursor: "pointer", transform: colour === c ? "scale(1.08)" : "none", transition: "transform var(--t-med) var(--ease-spring), box-shadow var(--t-med)" }}>
              <Badge name={clean || " "} colour={c} size={36} />
            </button>
          ))}
        </div>
      </fieldset>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn btn-primary btn-block" disabled={busy || (clean !== initial && status !== "available") || (!clean)}>{submitLabel}</button>
    </form>
  );
}
