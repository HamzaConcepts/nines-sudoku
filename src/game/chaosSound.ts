"use client";
import { useSettings } from "./settings";

/**
 * Chaos sounds: short, dry, physical (wood tick, glass, paper, metal), mixed under the
 * move sounds. Every attack shares one incoming warning so the ear learns it.
 * Synthesized with Web Audio, like the rest of the app's sounds.
 */
let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
function audio(): AudioContext | null {
  if (typeof window === "undefined" || !useSettings.getState().sound) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}
interface Tone { f: number; at?: number; dur?: number; type?: OscillatorType; vol?: number; to?: number }
function tone({ f, at = 0, dur = 0.15, type = "sine", vol = 0.06, to }: Tone) {
  const a = audio(); if (!a) return;
  const t = a.currentTime + 0.01 + at, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.03);
}
interface Noise { at?: number; dur?: number; type?: BiquadFilterType; f?: number; to?: number; q?: number; vol?: number; attack?: number }
function noise({ at = 0, dur = 0.2, type = "bandpass", f = 1000, to, q = 1, vol = 0.08, attack = 0.01 }: Noise) {
  const a = audio(); if (!a) return;
  if (!noiseBuf) {
    noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = a.currentTime + 0.01 + at, s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain();
  s.buffer = noiseBuf; fl.type = type; fl.frequency.setValueAtTime(f, t); if (to) fl.frequency.exponentialRampToValueAtTime(to, t + dur); fl.Q.value = q;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(attack, dur * 0.8)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(fl).connect(g).connect(a.destination); s.start(t, Math.random()); s.stop(t + dur + 0.05);
}

export const chaosSfx = {
  /** A spark lands in the meter; pitch rises with each segment. */
  tick: (n: number) => tone({ f: 523 * 2 ** ((n * 2) / 12), dur: 0.08, type: "triangle", vol: 0.04 }),
  gold: (n: number) => { const f = 523 * 2 ** ((n * 2) / 12); tone({ f, dur: 0.08, type: "triangle", vol: 0.045 }); tone({ f: f * 1.5, at: 0.045, dur: 0.12, vol: 0.03 }); },
  crack: () => { noise({ type: "lowpass", f: 900, dur: 0.12, vol: 0.12, attack: 0.003 }); tone({ f: 110, dur: 0.2, type: "square", vol: 0.025, to: 65 }); },
  draw: () => {
    [0, 1, 2, 3].forEach((i) => tone({ f: 784 * 2 ** ((i * 4) / 12), at: i * 0.05, dur: 0.14, vol: 0.035 }));
    noise({ type: "bandpass", f: 1500, to: 4500, q: 2, dur: 0.18, vol: 0.05, at: 0.2 });
    noise({ type: "bandpass", f: 1500, to: 4500, q: 2, dur: 0.18, vol: 0.05, at: 0.32 });
  },
  flip: () => noise({ type: "highpass", f: 3000, dur: 0.06, vol: 0.06, attack: 0.004 }),
  keep: () => { tone({ f: 784, dur: 0.08 }); tone({ f: 988, at: 0.07, dur: 0.08 }); tone({ f: 1319, at: 0.14, dur: 0.2, vol: 0.05 }); },
  select: () => { tone({ f: 660, dur: 0.05, type: "triangle", vol: 0.035 }); noise({ type: "highpass", f: 2500, dur: 0.04, vol: 0.025 }); },
  cancel: () => tone({ f: 440, dur: 0.06, type: "triangle", vol: 0.03, to: 330 }),
  cast: () => noise({ type: "bandpass", f: 500, to: 2800, q: 2.5, dur: 0.3, vol: 0.09, attack: 0.05 }),
  /** The one warning every incoming attack shares. */
  warn: () => { tone({ f: 523, dur: 0.14, vol: 0.055 }); tone({ f: 784, at: 0.17, dur: 0.22, vol: 0.06 }); },
  hit: () => { tone({ f: 880, dur: 0.08, vol: 0.04 }); tone({ f: 1320, at: 0.06, dur: 0.14, vol: 0.035 }); },
  splat: () => { noise({ type: "lowpass", f: 700, dur: 0.28, vol: 0.18, attack: 0.004 }); tone({ f: 220, to: 55, dur: 0.24, vol: 0.06 }); },
  squeegee: () => { noise({ type: "bandpass", f: 1100, to: 3400, q: 7, dur: 0.22, vol: 0.08, attack: 0.03 }); },
  freeze: () => {
    for (let i = 0; i < 16; i++) noise({ type: "highpass", f: 4500, dur: 0.025, vol: 0.05, at: i * 0.018 + Math.random() * 0.01, attack: 0.002 });
    tone({ f: 2093, dur: 0.35, vol: 0.018 });
  },
  chip: () => { tone({ f: 2600 + Math.random() * 600, dur: 0.05, type: "triangle", vol: 0.04 }); noise({ type: "highpass", f: 6000, dur: 0.035, vol: 0.05, attack: 0.002 }); },
  shatter: () => {
    [2093, 2349, 2637, 3136, 3520, 2794, 3951].forEach((f, i) => tone({ f: f * (1 + Math.random() * 0.02), at: i * 0.03, dur: 0.28, vol: 0.024 }));
    noise({ type: "highpass", f: 4000, dur: 0.3, vol: 0.06, attack: 0.003 });
  },
  fogIn: () => noise({ type: "lowpass", f: 180, to: 1100, dur: 1.1, vol: 0.07, attack: 0.45 }),
  fogOut: () => noise({ type: "lowpass", f: 1100, to: 180, dur: 0.8, vol: 0.045, attack: 0.05 }),
  strike: () => { noise({ type: "highpass", f: 2400, dur: 0.12, vol: 0.1, attack: 0.003 }); noise({ type: "lowpass", f: 500, dur: 0.6, vol: 0.035, attack: 0.12, at: 0.08 }); tone({ f: 440, at: 0.12, dur: 0.6, vol: 0.015 }); },
  lens: () => { noise({ type: "highpass", f: 5000, dur: 0.02, vol: 0.08, attack: 0.002 }); noise({ type: "highpass", f: 4000, dur: 0.025, vol: 0.07, at: 0.07, attack: 0.002 }); tone({ f: 3136, at: 0.1, dur: 0.22, vol: 0.018 }); },
  mirrorUp: () => { tone({ f: 660, to: 990, dur: 0.3, vol: 0.035 }); tone({ f: 1320, at: 0.15, dur: 0.35, vol: 0.02 }); },
  mirrorEnd: () => tone({ f: 990, to: 660, dur: 0.3, vol: 0.02 }),
  ting: () => { tone({ f: 1568, dur: 0.8, vol: 0.055 }); tone({ f: 2349, dur: 0.6, vol: 0.028 }); tone({ f: 3951, dur: 0.3, vol: 0.014 }); },
  reflect: () => noise({ type: "bandpass", f: 2800, to: 500, q: 2.5, dur: 0.28, vol: 0.08, attack: 0.02 }),
};
