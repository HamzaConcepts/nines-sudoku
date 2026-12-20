"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type Attack, type Card, type ChaosPublic, type ChaosSelf, type Effect,
  CARDS, HAND, LANTERN_MS, METER, SPY_MS, boxCells, boxOf, candidates, isAttack,
} from "@/game/chaos";
import { chaosSfx } from "@/game/chaosSound";
import { buzz } from "@/game/qol";
import { errorText } from "@/lib/errors";
import { centre, fly, pulse, q, spark, token } from "./fx";
import { iconSvg } from "./icons";

const EMPTY_SELF: ChaosSelf = { charge: 0, hand: [], offer: [], mirror_until: null };
const sel = {
  av: (uid: string) => `[data-chaos-av="${uid}"] [data-ring]`,
  slot: (i: number) => `[data-chaos-slot="${i}"]`,
  seg: (i: number) => `[data-chaos-seg="${i}"]`,
  cell: (c: number) => `[data-cell="${c}"]`,
};
/** Where an attack lands on your own screen. */
const zone = (e: Pick<Effect, "kind" | "box">) =>
  e.kind === "frost" ? q("[data-chaos-pad]") : e.kind === "ink" ? q(sel.cell(boxCells(e.box)[4])) : q("[data-chaos-board]");

export interface ChaosOptions {
  enabled: boolean;
  matchId: string;
  me: string;
  sb: SupabaseClient;
  nameOf: (uid: string) => string;
  /** Rivals still racing. */
  rivals: string[];
  say: (text: string) => void;
}

/** Everything Chaos needs on the match screen: state from the server, the meter as drawn, and the actions. */
export function useChaos(o: ChaosOptions) {
  const { enabled, matchId, me, sb } = o;
  const [pub, setPub] = useState<ChaosPublic | null>(null);
  const [self, setSelf] = useState<ChaosSelf>(EMPTY_SELF);
  const [shown, setShown] = useState(0);
  const [aim, setAim] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [tray, setTray] = useState<Card[] | null>(null);
  const [lit, setLit] = useState<{ cells: number[]; until: number; key: number } | null>(null);
  const [spy, setSpy] = useState<{ left: Record<string, number>; until: number } | null>(null);
  const [spied, setSpied] = useState<{ left: number; until: number } | null>(null);
  const [glint, setGlint] = useState<Record<string, number>>({});
  const [threat, setThreat] = useState<Record<string, number>>({});
  const [breaking, setBreaking] = useState<Record<string, number>>({});
  const [wiped, setWiped] = useState<Set<number>>(new Set());
  const [chipped, setChipped] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);

  const offset = useRef(0); // server ms minus local ms
  const pubRef = useRef<ChaosPublic | null>(null);
  const selfRef = useRef<ChaosSelf>(EMPTY_SELF);
  const shownRef = useRef(0);
  const seen = useRef<Map<number, Effect>>(new Map());
  const flights = useRef<Map<number, () => void>>(new Map());
  const myPlay = useRef(false);
  const first = useRef(true);
  const chipQueue = useRef<{ id: number; n: number } | null>(null);
  const optsRef = useRef(o);
  optsRef.current = o;

  const local = useCallback((iso: string | null | undefined) => (iso ? new Date(iso).getTime() - offset.current : 0), []);
  const setShownBoth = (n: number) => { shownRef.current = n; setShown(n); };

  /** Your own state changed (a move, a pick, a card played). */
  const takeSelf = useCallback((next: ChaosSelf) => { selfRef.current = next; setSelf(next); }, []);

  /** An attack flies at you: warning, a slow fall from the attacker, then it lands. */
  const incoming = useCallback((e: Effect, fromEl: Element | null) => {
    const ms = Math.max(250, local(e.lands_at) - Date.now());
    chaosSfx.warn();
    setThreat((t) => ({ ...t, [e.from]: Date.now() + ms }));
    optsRef.current.say(`${optsRef.current.nameOf(e.from)} is ${e.kind === "fog" ? "sending Fog" : e.kind === "ink" ? "throwing Ink" : "throwing Frost"} at you!`);
    const f = fly(token(iconSvg(e.kind, 20), "attack"), centre(fromEl), centre(zone(e)), { ms, arc: -20, ease: "cubic-bezier(.55,0,.75,.4)", spin: 360 });
    flights.current.set(e.id, f.cancel);
    void f.done.then(() => {
      flights.current.delete(e.id);
      const now = pubRef.current?.effects.find((x) => x.id === e.id);
      if (!now || now.target !== optsRef.current.me) return;
      buzz(140);
      if (e.kind === "ink") { chaosSfx.splat(); optsRef.current.say(`${optsRef.current.nameOf(e.from)} inked your board. Swipe across it to wipe it off.`); }
      else if (e.kind === "frost") { chaosSfx.freeze(); optsRef.current.say(`${optsRef.current.nameOf(e.from)} froze your pad. Tap the ice to chip it.`); }
      else { chaosSfx.fogIn(); optsRef.current.say(`${optsRef.current.nameOf(e.from)} fogged your notes. Your digits are safe.`); }
    });
  }, [local]);

  /** New public state, from a broadcast, a poll or match_state. */
  const ingest = useCallback((p: ChaosPublic, initial = false) => {
    offset.current = new Date(p.now).getTime() - Date.now();
    const prev = pubRef.current;
    pubRef.current = p;
    setPub(p);
    const { me: uid, nameOf, say } = optsRef.current;
    const skip = initial || first.current;
    first.current = false;
    for (const e of p.effects) {
      const was = seen.current.get(e.id);
      seen.current.set(e.id, e);
      if (skip || local(e.lands_at) <= Date.now()) continue;
      if (!was) {
        if (e.from === uid || (myPlay.current && e.target === uid && e.reflected)) continue; // our own throw animates itself
        if (e.target === uid) incoming(e, q(sel.av(e.from)));
        else { // one rival at another
          void fly(token(iconSvg(e.kind, 14), "attack", 22), centre(q(sel.av(e.from))), centre(q(sel.av(e.target))), { ms: local(e.lands_at) - Date.now(), arc: -30 }).done;
        }
      } else if (!was.reflected && e.reflected) {
        // A Mirror went up while it was in the air: it turns around.
        flights.current.get(e.id)?.();
        chaosSfx.ting(); chaosSfx.reflect();
        setBreaking((b) => ({ ...b, [e.from]: Date.now() }));
        if (e.target === uid) incoming(e, q(sel.av(e.from)));
        else {
          const start = e.from === uid ? zone(e) : q(sel.av(e.from));
          void fly(token(iconSvg(e.kind, 20), "attack"), centre(start), centre(q(sel.av(e.target))), { ms: local(e.lands_at) - Date.now(), arc: -40, spin: -300 }).done
            .then(() => chaosSfx.hit());
          if (e.from === uid) { say(`Mirror! ${CARDS[e.kind].name} bounced back to ${nameOf(e.target)}.`); }
        }
      }
    }
    const ev = p.event;
    if (!skip && ev?.user_id && ev.user_id !== uid) {
      if (ev.type === "spied") {
        chaosSfx.lens();
        setGlint((g) => ({ ...g, [ev.user_id!]: Date.now() }));
        if (typeof ev.left === "number") setSpied({ left: ev.left, until: Date.now() + SPY_MS });
        say(`${nameOf(ev.user_id)} used Spyglass and saw you have ${ev.left} cells left.`);
      } else if (ev.type === "mirror") {
        chaosSfx.mirrorUp();
        say(`${nameOf(ev.user_id)} raised a Mirror.`);
      }
    }
    // A rival's Mirror that broke on someone else's throw.
    if (prev && !skip) for (const pl of p.players) {
      const before = prev.players.find((x) => x.user_id === pl.user_id);
      if (before?.mirror_until && !pl.mirror_until && local(before.mirror_until) > Date.now() + 500) setBreaking((b) => ({ ...b, [pl.user_id]: Date.now() }));
    }
  }, [incoming, local]);

  /** Sparks from the cell into the meter, or a crack, after one of your moves. */
  const afterMove = useCallback((cell: number, next: ChaosSelf, gold: boolean) => {
    const before = selfRef.current;
    takeSelf(next);
    const dealt = next.offer.length > 0 && before.offer.length === 0;
    const target = dealt ? METER : next.charge;
    const from = q(sel.cell(cell));
    if (target < shownRef.current) {
      chaosSfx.crack();
      for (let i = target; i < shownRef.current; i++) pulse(q(sel.seg(i)), "crack", 460);
      setTimeout(() => setShownBoth(target), 450);
      optsRef.current.say("Mistake. Your meter lost two segments.");
      return;
    }
    const n = target - shownRef.current;
    for (let i = 0; i < n; i++) {
      const idx = shownRef.current + i;
      setTimeout(() => {
        void fly(spark(gold && i === n - 1), centre(from), centre(q(sel.seg(idx))), { ms: 420, arc: -30, ease: "cubic-bezier(.5,0,.6,1)" }).done.then(() => {
          shownRef.current = Math.max(shownRef.current, idx + 1);
          setShown(shownRef.current);
          (gold && i === n - 1 ? chaosSfx.gold : chaosSfx.tick)(idx);
          if (dealt && idx === METER - 1) deal(next.offer);
        });
      }, i * 90);
    }
    if (dealt && n === 0) deal(next.offer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeSelf]);

  /** A full meter empties into two face-down cards. */
  const deal = (offer: Card[]) => {
    chaosSfx.draw();
    pulse(q("[data-chaos-meter]"), "flash", 400);
    setTimeout(() => { setShownBoth(0); setTray(offer); }, 250);
  };

  // State on load or reconnect: no animations, the meter just shows what it is.
  const load = useCallback((c: (ChaosPublic & { me: ChaosSelf }) | undefined) => {
    if (!c) return;
    ingest(c, true);
    takeSelf(c.me);
    if (!flights.current.size) setShownBoth(c.me.offer.length ? METER : c.me.charge);
    if (c.me.offer.length) setTray(c.me.offer); else setTray(null);
  }, [ingest, takeSelf]);

  const rpc = useCallback(async <T,>(fn: string, args: Record<string, unknown>): Promise<T | null> => {
    const { data, error } = await sb.rpc(fn, { match_id: matchId, ...args });
    if (error) { optsRef.current.say(errorText(error)); return null; }
    return data as T;
  }, [sb, matchId]);

  const pick = useCallback(async (i: number, from: Element | null) => {
    if (busy || !tray) return;
    setBusy(true);
    const card = tray[i];
    chaosSfx.keep();
    const r = await rpc<ChaosSelf>("pick_card", { pick: i });
    setBusy(false);
    if (!r) return;
    const slot = r.hand.length - 1;
    await fly(token(iconSvg(card, 22), CARDS[card].family, 40), centre(from), centre(q(sel.slot(slot))), { ms: 380, arc: 10 }).done;
    setTray(null);
    takeSelf(r);
    setShownBoth(r.offer.length ? METER : r.charge);
    if (r.offer.length) deal(r.offer);
    optsRef.current.say(`${CARDS[card].name} is in your hand.`);
  }, [busy, tray, rpc, takeSelf]);

  const play = useCallback(async (slot: number, target?: string) => {
    const card = selfRef.current.hand[slot];
    if (!card || busy) return null;
    setBusy(true); setAim(null); setPicking(null);
    myPlay.current = true;
    const r = await rpc<ChaosSelf & { card: Card; effect: number | null; bounced: number; peek?: { user_id: string; left: number }[] }>(
      "play_card", { slot, ...(target ? { target } : {}) });
    setBusy(false);
    setTimeout(() => { myPlay.current = false; }, 1500);
    if (!r) return null;
    takeSelf({ charge: r.charge, hand: r.hand, offer: r.offer, mirror_until: r.mirror_until });
    if (r.offer.length && !tray) { setShownBoth(METER); deal(r.offer); }
    return r;
  }, [busy, rpc, takeSelf, tray]);

  const throwAt = useCallback(async (slot: number, uid: string) => {
    const card = selfRef.current.hand[slot] as Attack;
    const from = centre(q(sel.slot(slot)));
    chaosSfx.cast();
    const out = fly(token(iconSvg(card, 20), "attack"), from, centre(q(sel.av(uid))), { ms: 480, arc: -60, spin: 200 });
    const r = await play(slot, uid);
    await out.done;
    if (!r) return;
    const { nameOf, say } = optsRef.current;
    if (r.bounced) {
      chaosSfx.ting(); chaosSfx.reflect();
      setBreaking((b) => ({ ...b, [uid]: Date.now() }));
      say(`${nameOf(uid)}'s Mirror bounced your ${CARDS[card].name} back!`);
      const e = pubRef.current?.effects.find((x) => x.id === r.effect) ?? { kind: card, box: 4 } as Effect;
      await fly(token(iconSvg(card, 20), "attack"), centre(q(sel.av(uid))), centre(zone(e)), { ms: 520, arc: 30, spin: -200 }).done;
      buzz(140);
      if (card === "ink") chaosSfx.splat(); else if (card === "frost") chaosSfx.freeze(); else chaosSfx.fogIn();
      return;
    }
    // It reaches them when the warning ends; they see it fall for 1.5 s.
    chaosSfx.hit();
    say(card === "ink" ? `Ink is on its way to ${nameOf(uid)}.` : card === "frost" ? `Frost is on its way to ${nameOf(uid)}.` : `Fog is drifting toward ${nameOf(uid)}.`);
  }, [play]);

  const tapCard = useCallback((slot: number) => {
    const card = selfRef.current.hand[slot];
    if (!card || busy || tray) return;
    if (aim === slot || picking === slot) { setAim(null); setPicking(null); chaosSfx.cancel(); optsRef.current.say(""); return; }
    setAim(null); setPicking(null);
    if (isAttack(card)) {
      const rivals = optsRef.current.rivals;
      if (rivals.length === 1) { void throwAt(slot, rivals[0]); return; }
      chaosSfx.select(); setAim(slot);
      optsRef.current.say(`Tap a rival to ${CARDS[card].verb}.`);
    } else if (card === "lantern") {
      chaosSfx.select(); setPicking(slot);
      optsRef.current.say("Tap a digit. Lantern lights where it can go in this box.");
    } else if (card === "spyglass") {
      void play(slot).then((r) => {
        if (!r?.peek) return;
        chaosSfx.lens();
        setSpy({ left: Object.fromEntries(r.peek.map((x) => [x.user_id, x.left])), until: Date.now() + SPY_MS });
        optsRef.current.say(r.peek.map((x) => `${optsRef.current.nameOf(x.user_id)}: ${x.left} left`).join(" · "));
      });
    } else {
      void play(slot).then((r) => {
        if (!r) return;
        chaosSfx.mirrorUp();
        optsRef.current.say(r.bounced ? "Mirror! It caught the attack in the air." : "Mirror up for 45 seconds. Rivals can see it.");
      });
    }
  }, [aim, picking, busy, tray, throwAt, play]);

  const tapRival = useCallback((uid: string) => { if (aim !== null) void throwAt(aim, uid); }, [aim, throwAt]);

  /** Lantern: a digit was chosen. Lights the cells of the box that can still take it. */
  const lantern = useCallback((d: number, values: number[], ok: (c: number) => boolean, selected: number | null) => {
    if (picking === null) return false;
    const b = selected !== null ? boxOf(selected)
      : [...Array(9).keys()].sort((x, y) => boxCells(y).filter((c) => !values[c]).length - boxCells(x).filter((c) => !values[c]).length)[0];
    const spots = boxCells(b).filter((c) => !values[c] && candidates(values, ok, c).includes(d));
    if (!spots.length) { chaosSfx.cancel(); optsRef.current.say(`${d} can't go anywhere new in this box. Pick another digit.`); return true; }
    void play(picking).then((r) => {
      if (!r) return;
      chaosSfx.strike();
      setLit({ cells: spots, until: Date.now() + LANTERN_MS, key: Date.now() });
      optsRef.current.say(`Lantern: ${spots.length === 1 ? "one cell" : `${spots.length} cells`} in this box can take ${d}.`);
    });
    return true;
  }, [picking, play]);

  const wipe = useCallback((id: number) => {
    setWiped((w) => new Set(w).add(id));
    optsRef.current.say("Wiped clean.");
    void rpc("fight_effect", { effect_id: id, action: "wipe" });
  }, [rpc]);

  const chip = useCallback((id: number) => {
    chaosSfx.chip();
    setChipped((c) => ({ ...c, [id]: (c[id] ?? 0) + 500 }));
    if (chipQueue.current && chipQueue.current.id === id) { chipQueue.current.n++; return; }
    chipQueue.current = { id, n: 1 };
    setTimeout(() => {
      const qd = chipQueue.current; chipQueue.current = null;
      if (qd) void rpc("fight_effect", { effect_id: qd.id, action: "chip", n: qd.n });
    }, 300);
  }, [rpc]);

  const cancel = useCallback(() => { setAim(null); setPicking(null); }, []);

  // Reset when leaving the match.
  useEffect(() => () => { flights.current.forEach((c) => c()); }, []);

  /** Effect windows in local time, with your wipes and chips applied. */
  const windows = useCallback((e: Effect) => {
    const lands = local(e.lands_at);
    const ends = wiped.has(e.id) ? 0 : local(e.ends_at) - (chipped[e.id] ?? 0);
    return { lands, ends };
  }, [local, wiped, chipped]);

  const active = useCallback((uid: string, kind: Attack | null, now: number) =>
    (pub?.effects ?? []).find((e) => e.target === uid && (!kind || e.kind === kind) && windows(e).lands <= now && now < windows(e).ends) ?? null,
  [pub, windows]);

  const playerInfo = useCallback((uid: string) => pub?.players.find((p) => p.user_id === uid), [pub]);

  return {
    enabled, pub, self, shown, aim, picking, tray, lit, spy, spied, glint, threat, breaking, busy, wiped,
    local, windows, active, playerInfo,
    ingest, load, afterMove, pick, tapCard, tapRival, lantern, wipe, chip, cancel, HAND,
  };
}
export type ChaosApi = ReturnType<typeof useChaos>;
