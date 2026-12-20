"use client";
import { useSettings } from "./settings";

/**
 * Small synthesized sounds (Web Audio), so there are no audio files to load.
 * Each one tells the player something: a digit landed, a mistake, a finished unit,
 * a friend's move, a reaction, a request.
 */
let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

interface Note { f: number; at?: number; dur?: number; type?: OscillatorType; vol?: number }

function play(notes: Note[]) {
  if (!useSettings.getState().sound) return;
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + 0.01;
  for (const n of notes) {
    const o = a.createOscillator();
    const g = a.createGain();
    const start = t0 + (n.at ?? 0);
    const dur = n.dur ?? 0.15;
    o.type = n.type ?? "sine";
    o.frequency.setValueAtTime(n.f, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(n.vol ?? 0.08, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(a.destination);
    o.start(start);
    o.stop(start + dur + 0.02);
  }
}

export const sfx = {
  /** A digit placed (before it is judged). */
  tap: () => play([{ f: 520, dur: 0.05, type: "triangle", vol: 0.03 }]),
  note: () => play([{ f: 880, dur: 0.04, type: "triangle", vol: 0.02 }]),
  correct: () => play([{ f: 784, dur: 0.12, vol: 0.06 }, { f: 1175, at: 0.06, dur: 0.18, vol: 0.05 }]),
  wrong: () => play([{ f: 196, dur: 0.18, type: "square", vol: 0.04 }, { f: 147, at: 0.08, dur: 0.22, type: "square", vol: 0.035 }]),
  unit: () => play([{ f: 659, dur: 0.12 }, { f: 880, at: 0.08, dur: 0.14 }, { f: 1319, at: 0.16, dur: 0.24, vol: 0.06 }]),
  solved: () => play([523, 659, 784, 1047, 1319].map((f, i) => ({ f, at: i * 0.09, dur: 0.3, vol: 0.07 }))),
  lost: () => play([{ f: 392, dur: 0.25 }, { f: 330, at: 0.2, dur: 0.25 }, { f: 262, at: 0.4, dur: 0.45 }]),
  /** The opponent or a teammate made a mistake. */
  otherWrong: () => play([{ f: 330, dur: 0.1, type: "triangle", vol: 0.04 }, { f: 247, at: 0.07, dur: 0.14, type: "triangle", vol: 0.035 }]),
  /** A teammate placed a digit (co-op). */
  otherPlace: () => play([{ f: 660, dur: 0.06, type: "triangle", vol: 0.025 }]),
  reaction: () => play([{ f: 988, dur: 0.08, vol: 0.05 }, { f: 1319, at: 0.05, dur: 0.12, vol: 0.04 }]),
  countdown: () => play([{ f: 660, dur: 0.12, vol: 0.06 }]),
  go: () => play([{ f: 1047, dur: 0.25, vol: 0.07 }]),
  /** Interactive versus: someone else finished a row, column or box. */
  milestone: () => play([{ f: 587, dur: 0.08, type: "triangle", vol: 0.035 }, { f: 784, at: 0.07, dur: 0.12, type: "triangle", vol: 0.03 }]),
  /** Someone is down to their last few cells. */
  stretch: () => play([{ f: 440, dur: 0.14, vol: 0.05 }, { f: 440, at: 0.2, dur: 0.14, vol: 0.05 }, { f: 659, at: 0.4, dur: 0.24, vol: 0.06 }]),
  /** Chaos: you earned a power-up. */
  powerup: () => play([{ f: 784, dur: 0.08 }, { f: 988, at: 0.07, dur: 0.08 }, { f: 1319, at: 0.14, dur: 0.2, vol: 0.06 }]),
  /** Chaos: a power-up was used on you. */
  fog: () => play([{ f: 294, dur: 0.3, type: "triangle", vol: 0.05 }, { f: 220, at: 0.15, dur: 0.35, type: "triangle", vol: 0.04 }]),
  request: () => play([{ f: 880, dur: 0.12 }, { f: 1175, at: 0.12, dur: 0.2 }]),
};
