"use client";
import { ReactNode, useEffect, useRef } from "react";

/** A bottom sheet dialog: used for confirmations and the in-game menu. Esc closes it. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[autofocus], button, a[href]");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab" && ref.current) {
        // Keep focus inside the sheet.
        const items = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")];
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 20 }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} className="card stack"
        style={{ width: "100%", maxWidth: 440, margin: 16, boxShadow: "var(--shadow-sheet)", background: "var(--paper)" }}>
        {children}
      </div>
    </div>
  );
}
