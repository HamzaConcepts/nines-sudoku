"use client";
import { Difficulty, DIFFICULTIES } from "@/engine";
import { LEVELS } from "@/game/levels";

/** The five levels as a list: colour dot, playful name, plain level and a one-line blurb. */
export function LevelPicker({ value, onChange, label = "Difficulty" }: { value: Difficulty; onChange: (d: Difficulty) => void; label?: string }) {
  return (
    <div className="choice-list" role="group" aria-label={label}>
      {DIFFICULTIES.map((d) => (
        <button key={d} type="button" className="choice" aria-pressed={value === d} onClick={() => onChange(d)}
          aria-label={`${LEVELS[d].name}, ${LEVELS[d].plain}`} aria-describedby={`lvl-${label}-${d}`}>
          <span className="dot" style={{ background: `var(--lvl-${d})` }} aria-hidden />
          <span className="text">
            <span className="name">{LEVELS[d].name} <span className="hint">· {LEVELS[d].plain}</span></span>
            <span className="hint blurb" id={`lvl-${label}-${d}`}>{LEVELS[d].blurb}</span>
          </span>
          <span className="tick" aria-hidden />
        </button>
      ))}
    </div>
  );
}
