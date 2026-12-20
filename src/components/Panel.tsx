"use client";
import { ReactNode, useEffect, useRef, useState } from "react";
import { BackIcon } from "./Icons";

/**
 * A side panel that slides in from the right. Swipe it right, tap outside, press Esc
 * or the back arrow to close. Its body scrolls on its own, so the page under it never does.
 */
export function Panel({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(false);

  const close = () => {
    if (leaving) return;
    setLeaving(true);
    const reduce = document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(onClose, reduce ? 0 : 200);
  };

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); prev?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="panel-scrim" data-leaving={leaving || undefined} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="panel"
        data-leaving={leaving || undefined}
        style={dx ? { transform: `translateX(${dx}px)`, transition: "none" } : undefined}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, on: false }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const mx = e.clientX - d.x, my = e.clientY - d.y;
          // Only a mostly-horizontal drag to the right moves the panel; vertical drags scroll.
          if (!d.on && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.5 && mx > 0) d.on = true;
          if (d.on) setDx(Math.max(0, mx));
        }}
        onPointerUp={() => { const on = drag.current?.on; drag.current = null; if (on && dx > 80) close(); else setDx(0); }}
        onPointerCancel={() => { drag.current = null; setDx(0); }}
      >
        <header className="panel-head">
          <button type="button" className="panel-back" onClick={close} aria-label="Close"><BackIcon /></button>
          <h2>{title}</h2>
        </header>
        <div className="panel-body">{children}</div>
        {footer && <div className="panel-foot">{footer}</div>}
      </div>
    </div>
  );
}
