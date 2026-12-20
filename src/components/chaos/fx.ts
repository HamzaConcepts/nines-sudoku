"use client";
/** Things that travel across the screen in Chaos: sparks, thrown cards, bounces. */

export const reducedMotion = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce");

let layer: HTMLDivElement | null = null;
function flyLayer(): HTMLDivElement {
  if (layer && document.body.contains(layer)) return layer;
  layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "60" });
  document.body.appendChild(layer);
  return layer;
}

export interface Pt { x: number; y: number }
export const centre = (el: Element | null | undefined): Pt | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
export const q = (sel: string) => (typeof document === "undefined" ? null : document.querySelector(sel));

export interface Flight { done: Promise<void>; cancel: () => void }

/** Moves el from a to b along a gentle arc, then removes it. */
export function fly(el: HTMLElement, a: Pt | null, b: Pt | null, o: { ms?: number; arc?: number; ease?: string; spin?: number } = {}): Flight {
  const { ms = 450, arc = -50, ease = "cubic-bezier(.3,.7,.4,1)", spin = 0 } = o;
  if (!a || !b || reducedMotion() || typeof el.animate !== "function") {
    return { done: new Promise((r) => setTimeout(r, Math.min(ms, 150))), cancel: () => {} };
  }
  flyLayer().appendChild(el);
  Object.assign(el.style, { position: "absolute", left: "0", top: "0" });
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + arc;
  const anim = el.animate([
    { transform: `translate(${a.x}px,${a.y}px) translate(-50%,-50%) scale(.7) rotate(0deg)` },
    { transform: `translate(${mx}px,${my}px) translate(-50%,-50%) scale(1.12) rotate(${spin / 2}deg)`, offset: 0.5 },
    { transform: `translate(${b.x}px,${b.y}px) translate(-50%,-50%) scale(1) rotate(${spin}deg)` },
  ], { duration: Math.max(80, ms), easing: ease, fill: "forwards" });
  const done = anim.finished.then(() => el.remove(), () => el.remove());
  return { done, cancel: () => { anim.cancel(); el.remove(); } };
}

/** A round token in the card's family colour, carrying its icon. */
export function token(svg: string, family: string, size = 36): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = svg;
  Object.assign(el.style, {
    width: `${size}px`, height: `${size}px`, borderRadius: "50%", display: "grid", placeItems: "center", color: "var(--paper)",
    background: `var(--chaos-${family})`, border: "2px solid var(--paper)", boxSizing: "border-box",
  });
  const s = el.querySelector("svg");
  if (s) { s.setAttribute("width", String(Math.round(size * 0.55))); s.setAttribute("height", String(Math.round(size * 0.55))); }
  return el;
}

export function spark(gold: boolean): HTMLElement {
  const el = document.createElement("div");
  const c = gold ? "var(--chaos-boost)" : "var(--you)";
  Object.assign(el.style, { width: "9px", height: "9px", borderRadius: "50%", background: c, border: "1.5px solid var(--paper)" });
  return el;
}

/** Restarts a one-shot CSS animation class on an element. */
export function pulse(el: Element | null, cls: string, ms: number) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}
