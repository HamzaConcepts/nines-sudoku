"use client";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/Badge";
import { type Card, CARDS, INK_WIPES, METER, boxCells } from "@/game/chaos";
import { chaosSfx } from "@/game/chaosSound";
import { reducedMotion } from "./fx";
import { CardIcon } from "./icons";
import type { ChaosApi } from "./useChaos";
import c from "./Chaos.module.css";

const HEX = "M32 1 58.8 16.5v31L32 63 5.2 47.5v-31z";
const RING = 2 * Math.PI * 25;

export interface RailPlayer {
  user_id: string; username: string; badge_colour: number; correct_cells: number; mistakes: number; outcome: string | null;
}

/** You and your rivals: progress rings, strikes, cards held, Mirror, and what hit them. */
export function RivalRail(p: {
  players: RailPlayer[]; me: string; total: number; limit: number; now: number; finished: boolean;
  seat: (uid: string) => string; chaos: ChaosApi; reactions: Record<string, { emoji: string; at: number }>; flash: Record<string, number>;
}) {
  const { chaos, now } = p;
  const mine = p.players.find((x) => x.user_id === p.me);
  const rivals = p.players.filter((x) => x.user_id !== p.me);
  const one = (pl: RailPlayer, you: boolean) => {
    const info = chaos.playerInfo(pl.user_id);
    const mirror = !p.finished && Boolean(info?.mirror_until && chaos.local(info.mirror_until) > now);
    const fading = mirror && chaos.local(info!.mirror_until) - now < 5000;
    const hit = you ? null : chaos.active(pl.user_id, null, now);
    // Spyglass numbers are for the player who used it only; rivals just see the glint.
    // The count stays live for the 6 s, so it matches the ring as rivals keep playing.
    const spied = !you && chaos.spy && chaos.spy.until > now && pl.user_id in chaos.spy.left;
    const spyLeft = spied ? Math.max(0, p.total - pl.correct_cells) : null;
    // Rings are rounded to a tenth: you can tell who leads, not by exactly how much.
    const exact = pl.correct_cells / Math.max(1, p.total);
    const shown = you || spyLeft !== null ? exact : Math.round(exact * 10) / 10;
    const aimable = !you && chaos.aim !== null && !pl.outcome;
    const out = !p.finished && (pl.outcome === "lost" || pl.outcome === "left");
    const cls = [c.av, aimable ? c.aim : "", (chaos.threat[pl.user_id] ?? 0) > now ? c.threat : "",
      now - (chaos.glint[pl.user_id] ?? 0) < 1800 ? c.glint : "", now - (chaos.breaking[pl.user_id] ?? 0) < 460 ? c.break : "",
      mirror ? c.shield : "", fading ? c.fade : "", out ? c.out : ""].join(" ");
    const reaction = p.reactions[pl.user_id] && now - p.reactions[pl.user_id].at < 3000 ? p.reactions[pl.user_id].emoji : null;
    const label = `${you ? "You" : pl.username}: ${spyLeft !== null ? `${spyLeft} cells left` : `about ${Math.round(shown * 100)}% done`}, ${pl.mistakes} of ${p.limit} mistakes`
      + `${info?.cards ? `, holding ${info.cards} card${info.cards === 1 ? "" : "s"}` : ""}${mirror ? ", Mirror up" : ""}${hit ? `, hit by ${CARDS[hit.kind].name}` : ""}${out ? `, ${pl.outcome === "left" ? "left" : "out"}` : ""}`;
    const body = (
      <>
        <span className={c.ringWrap} data-ring>
          <svg className={c.ring} viewBox="0 0 64 64" aria-hidden>
            <circle className={c.trk} cx="32" cy="32" r="25" />
            <circle className={c.prg} cx="32" cy="32" r="25" style={{ stroke: p.seat(pl.user_id), strokeDasharray: RING, strokeDashoffset: RING * (1 - Math.min(1, shown)) }} />
            <path className={c.hex} d={HEX} />
          </svg>
          <span className={c.face}><Badge name={pl.username} colour={pl.badge_colour} size={38} /></span>
          <span className={`${c.left} ${spyLeft !== null ? c.leftOn : ""}`} aria-hidden><b className="tabular">{spyLeft ?? ""}</b>left</span>
          {hit && <span className={c.hitBadge} aria-hidden><CardIcon card={hit.kind} size={14} /></span>}
          {reaction && <span className={c.reaction} aria-hidden>{reaction}</span>}
        </span>
        <span className={c.nm}>{you ? "You" : pl.username}{out ? <span className="muted"> · {pl.outcome === "left" ? "left" : "out"}</span> : null}</span>
        <span className={c.under} aria-hidden>
          <span className={`${c.strikes} ${now - (p.flash[pl.user_id] ?? 0) < 1200 ? c.strikesFlash : ""}`}>
            {Array.from({ length: p.limit }, (_, i) => <span key={i} className={`${c.strike} ${i < pl.mistakes ? c.strikeOn : ""}`} />)}
          </span>
          {!you && Array.from({ length: info?.cards ?? 0 }, (_, i) => <span key={i} className={c.mini} />)}
        </span>
      </>
    );
    return you ? (
      <div key={pl.user_id} className={cls} data-chaos-av={pl.user_id} role="img" aria-label={label}>{body}</div>
    ) : (
      <button key={pl.user_id} type="button" className={cls} data-chaos-av={pl.user_id} aria-label={aimable ? `Aim at ${label}` : label}
        aria-disabled={!aimable} onClick={() => chaos.tapRival(pl.user_id)}>{body}</button>
    );
  };
  return (
    <div className={c.rail} aria-label="Players">
      {mine && one(mine, true)}
      <span className={c.divider} aria-hidden />
      {rivals.map((r) => one(r, false))}
    </div>
  );
}

/** Nine segments under the board. Sparks fill it; mistakes crack it; full, it deals two cards. */
export function ChargeMeter({ chaos }: { chaos: ChaosApi }) {
  const waiting = chaos.self.charge >= METER && chaos.self.hand.length >= chaos.HAND && !chaos.tray;
  return (
    <div className={`${c.meter} ${waiting ? c.full : ""}`} data-chaos-meter role="meter" aria-label="Charge" aria-valuemin={0} aria-valuemax={METER}
      aria-valuenow={chaos.shown} aria-valuetext={waiting ? "Full. Play a card to draw another" : `${chaos.shown} of ${METER}`}>
      {Array.from({ length: METER }, (_, i) => <span key={i} data-chaos-seg={i} className={`${c.seg} ${i < chaos.shown ? c.segOn : ""}`} />)}
    </div>
  );
}

/** Your two card slots. */
export function Hand({ chaos, disabled }: { chaos: ChaosApi; disabled?: boolean }) {
  return (
    <div className={c.hand} role="group" aria-label="Your cards">
      {Array.from({ length: chaos.HAND }, (_, i) => {
        const k = chaos.self.hand[i];
        const up = chaos.aim === i || chaos.picking === i;
        return (
          <div key={i} className={c.slot} data-chaos-slot={i}>
            {k && (
              <button key={`${k}-${chaos.self.hand.length}`} type="button" className={`${c.card} ${c[k === "mirror" ? "defence" : CARDS[k].family]} ${up ? c.up : ""}`}
                aria-pressed={up} disabled={disabled || chaos.busy} onClick={() => chaos.tapCard(i)} aria-label={`${CARDS[k].name}: ${CARDS[k].desc}`}>
                <CardIcon card={k} size={24} />
                <b>{CARDS[k].name}</b>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Over the board: the draw, Lantern light, Ink and Fog. */
export function BoardLayer({ chaos, me, now, onSelect }: { chaos: ChaosApi; me: string; now: number; onSelect: (cell: number) => void }) {
  const ink = chaos.active(me, "ink", now);
  const fog = chaos.active(me, "fog", now);
  const lit = chaos.lit && chaos.lit.until > now ? chaos.lit : null;
  return (
    <div className={c.layer} data-chaos-board>
      {lit && lit.cells.map((x) => (
        <span key={`${lit.key}-${x}`} className={c.lit} style={{ gridRow: Math.floor(x / 9) + 1, gridColumn: (x % 9) + 1 }} />
      ))}
      {fog && <Fog key={fog.id} until={chaos.windows(fog).ends} from={chaos.windows(fog).lands} now={now} />}
      {ink && <Ink key={ink.id} box={ink.box} onWipe={() => chaos.wipe(ink.id)} onSelect={onSelect} />}
      {chaos.tray && <Draw offer={chaos.tray} onPick={(i, el) => void chaos.pick(i, el)} busy={chaos.busy} />}
    </div>
  );
}

function Fog({ from, until, now }: { from: number; until: number; now: number }) {
  const left = Math.max(0, (until - now) / Math.max(1, until - from));
  useEffect(() => () => chaosSfx.fogOut(), []);
  return <div className={c.haze} style={{ opacity: 0.25 + 0.75 * left }} aria-hidden />;
}

/** An ink blot on one box. Swipe across it to wipe it; a tap still selects the cell under it. */
function Ink({ box, onWipe, onSelect }: { box: number; onWipe: () => void; onSelect: (cell: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState(0);
  const r0 = Math.floor(box / 3) * 3, c0 = (box % 3) * 3;
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext("2d"); if (!g) return;
    g.scale(dpr, dpr);
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.36, ph = [0, 1, 2].map(() => Math.random() * 6.28);
    const rad = (t: number) => R * (1 + 0.13 * Math.sin(3 * t + ph[0]) + 0.08 * Math.sin(5 * t + ph[1]) + 0.05 * Math.sin(11 * t + ph[2]));
    g.fillStyle = getComputedStyle(cv).getPropertyValue("--chaos-ink").trim() || "#0E0C1F";
    g.beginPath();
    for (let i = 0; i <= 48; i++) { const t = (i / 48) * Math.PI * 2, r = rad(t); g[i ? "lineTo" : "moveTo"](cx + Math.cos(t) * r, cy + Math.sin(t) * r); }
    g.closePath(); g.fill();
    for (let i = 0; i < 9; i++) {
      const t = Math.random() * 6.28, d = rad(t) * (1.08 + Math.random() * 0.22), s = 1.5 + Math.random() * 3.5;
      g.beginPath(); g.ellipse(cx + Math.cos(t) * d, cy + Math.sin(t) * d, s * (1 + Math.random()), s, t, 0, 7); g.fill();
    }
    g.globalCompositeOperation = "destination-out"; g.lineCap = "round"; g.lineWidth = w * 0.26;
    let at: [number, number] | null = null, dist = 0, sounded = false, n = 0;
    const pos = (e: PointerEvent): [number, number] => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const down = (e: PointerEvent) => { cv.setPointerCapture(e.pointerId); at = pos(e); dist = 0; sounded = false; };
    const move = (e: PointerEvent) => {
      if (!at) return;
      const p = pos(e); dist += Math.hypot(p[0] - at[0], p[1] - at[1]);
      g.beginPath(); g.moveTo(at[0], at[1]); g.lineTo(p[0], p[1]); g.stroke(); at = p;
      if (dist > 12 && !sounded) { sounded = true; chaosSfx.squeegee(); }
    };
    const up = (e: PointerEvent) => {
      at = null;
      if (dist < 8) {
        // A tap: select the cell underneath.
        const b = cv.parentElement!.parentElement!.getBoundingClientRect();
        const col = Math.floor(((e.clientX - b.left) / b.width) * 9), row = Math.floor(((e.clientY - b.top) / b.height) * 9);
        if (row >= 0 && row < 9 && col >= 0 && col < 9) onSelect(row * 9 + col);
        return;
      }
      n++; setStrokes(n);
      if (n >= INK_WIPES) onWipe();
    };
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up);
    return () => { cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up); };
    // Drawn once per blot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={c.inkArea} style={{ gridRow: `${r0 + 1} / span 3`, gridColumn: `${c0 + 1} / span 3` }}>
      <canvas ref={ref} className={c.ink} role="img" aria-label={`Ink blot. Swipe across it ${INK_WIPES - strokes} more times to wipe it off`} />
    </div>
  );
}

/** Two face-down cards rise from the meter and flip; tap one to keep. */
function Draw({ offer, onPick, busy }: { offer: Card[]; onPick: (i: number, el: Element) => void; busy: boolean }) {
  const [flipped, setFlipped] = useState(reducedMotion());
  const [kept, setKept] = useState<number | null>(null);
  useEffect(() => {
    if (flipped) return;
    const t1 = setTimeout(() => { setFlipped(true); chaosSfx.flip(); }, 380);
    const t2 = setTimeout(() => chaosSfx.flip(), 500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [flipped]);
  return (
    <div className={c.tray} role="dialog" aria-label="Pick a card to keep">
      <p className={c.trayTitle}>Keep one</p>
      <div className={c.trayRow}>
        {offer.map((k, i) => (
          <button key={`${k}-${i}`} type="button" disabled={busy || kept !== null}
            className={`${c.dc} ${c[k === "mirror" ? "defence" : CARDS[k].family]} ${flipped ? c.flipped : ""} ${kept !== null && kept !== i ? c.gone : ""} ${kept === i ? c.keep : ""}`}
            style={{ animationDelay: `${i * 70}ms` }}
            onClick={(e) => { setKept(i); onPick(i, e.currentTarget); }} aria-label={`Keep ${CARDS[k].name}: ${CARDS[k].desc}`}>
            <span className={c.dcIn}>
              <span className={c.dcBack} />
              <span className={c.dcFace}>
                <i>{CARDS[k].family}</i>
                <CardIcon card={k} size={36} />
                <b>{CARDS[k].name}</b>
                <span>{CARDS[k].desc}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Frost over the number pad. Tap to chip it; it shatters when it ends. */
/** How long the pad ignores taps after the ice shatters. */
const GUARD_MS = 500;

export function FrostLayer({ chaos, me, now }: { chaos: ChaosApi; me: string; now: number }) {
  const frost = chaos.active(me, "frost", now);
  const [cracks, setCracks] = useState<string[]>([]);
  const [shards, setShards] = useState<number | null>(null);
  // Hamza asked for this: a quick last tap on the ice must not land on a pad key once it shatters.
  const [guard, setGuard] = useState(false);
  const was = useRef<number | null>(null);
  const edge = useRef<string>("");
  if (frost && !edge.current) {
    let d = "";
    for (let i = 0; i < 26; i++) {
      const side = i % 4, t = Math.random();
      const x = side === 0 || side === 2 ? t * 100 : side === 1 ? 100 : 0, y = side === 0 ? 0 : side === 2 ? 100 : t * 100;
      const a = Math.atan2(50 - y, 50 - x) + (Math.random() - 0.5) * 0.9, len = 4 + Math.random() * 9;
      d += `M${x.toFixed(1)} ${y.toFixed(1)}l${(Math.cos(a) * len).toFixed(1)} ${(Math.sin(a) * len).toFixed(1)}`;
    }
    edge.current = d;
  }
  useEffect(() => {
    if (frost) { was.current = frost.id; return; }
    if (was.current !== null) {
      was.current = null; edge.current = ""; setCracks([]);
      chaosSfx.shatter();
      setShards(Date.now());
      setGuard(true);
      const g = setTimeout(() => setGuard(false), GUARD_MS);
      const t = setTimeout(() => setShards(null), 800);
      return () => { clearTimeout(g); clearTimeout(t); };
    }
  }, [frost]);
  // The frame between the ice going and the shards appearing is guarded too.
  const breaking = !frost && was.current !== null;
  if (!frost && shards === null && !breaking) return null;
  if (!frost) {
    return (
      <div className={guard || breaking ? `${c.shards} ${c.guard}` : c.shards} aria-hidden>
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className={c.shard} style={{ left: `${(i * 37) % 92}%`, top: `${(i * 53) % 70}%`, ["--dx" as string]: `${((i * 29) % 60) - 30}px`, ["--rot" as string]: `${((i * 71) % 220) - 110}deg` }} />
        ))}
      </div>
    );
  }
  return (
    <button type="button" className={c.frost} aria-label="Your pad is frozen. Tap to chip the ice"
      onPointerDown={(e) => {
        const b = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - b.left) / b.width) * 100, y = ((e.clientY - b.top) / b.height) * 100;
        let d = "";
        for (let i = 0; i < 3; i++) {
          let px = x, py = y, a = Math.random() * Math.PI * 2;
          d += `M${px.toFixed(1)} ${py.toFixed(1)}`;
          for (let j = 0; j < 3; j++) { a += (Math.random() - 0.5) * 1.2; px += Math.cos(a) * (3 + Math.random() * 5); py += Math.sin(a) * (6 + Math.random() * 10); d += `L${px.toFixed(1)} ${py.toFixed(1)}`; }
        }
        setCracks((cs) => [...cs, d]);
        chaos.chip(frost.id);
      }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <path className={c.crystal} d={edge.current} vectorEffect="non-scaling-stroke" />
        {cracks.map((d, i) => <path key={i} className={c.crack} d={d} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <span className={c.frostLabel}>Frozen · tap to chip</span>
    </button>
  );
}

export { boxCells };
