"use client";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Board, Cursor } from "@/components/Board";
import { Clock, formatTime, MistakeCounter, NumberPad, ToolBar } from "@/components/Controls";
import s from "@/components/Game.module.css";
import { BackIcon, EyeIcon, FlagIcon, FogIcon, PauseIcon } from "@/components/Icons";
import { Sheet } from "@/components/Sheet";
import { buzz, useWakeLock } from "@/game/qol";
import { Badge } from "@/components/Badge";
import { CELL_UNITS, UNITS } from "@/engine";
import * as M from "@/game/model";
import { useSettings } from "@/game/settings";
import { useKeyboard } from "@/game/useKeyboard";
import { useActiveDigit } from "@/game/useActiveDigit";
import { sfx } from "@/game/sound";
import { errorText } from "@/lib/errors";
import { PLAYER_COLOURS, useSession } from "@/lib/session";
import { fire, supabaseBrowser } from "@/lib/supabase/client";
import { LEVELS } from "@/game/levels";
import { modeName } from "@/game/modes";

interface Player {
  user_id: string; username: string; badge_colour: number; colour: number;
  correct_cells: number; mistakes: number; finished_ms: number | null; outcome: string | null; pauses_used: number; last_seq: number;
  streak?: number; powerup_count?: number; powerups?: string[];
}
interface MatchRow {
  id: string; mode: "versus" | "coop"; difficulty: string; mistake_limit: number; time_limit_min: number | null;
  givens: string; empty_cells: number; status: "playing" | "finished"; starts_at: string; ended_at: string | null;
  paused_at: string | null; winner_id: string | null; result: string | null; team_correct: number; team_mistakes: number;
  interactive?: boolean; chaos?: boolean;
}
/** Interactive versus: what we last heard about an opponent. Times are local Date.now(). */
interface Cue { box?: number; boxAt?: number; streak?: number; streakAt?: number; milestone?: string; milestoneAt?: number }
type Powerup = "fog" | "peek";
const GHOST_MS = 10000;   // the box glow fades this long after their last move
const STREAK_MS = 12000;  // matches private.streak_gap_ms() on the server
const FLAME_AT = 3;       // quick correct moves in a row that light the flame
const STRETCH = 10;       // final stretch: fewer than this many cells left
const PEEK_MS = 6000;
interface Move { user_id: string; seq: number; cell: number; digit: number; correct: boolean }
interface MatchState { match: MatchRow; now: string; server_ms: number; players: Player[]; moves: Move[]; solution: string | null }

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

export default function MatchGame() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const settings = useSettings();
  const { profile } = useSession();
  const me = profile?.id ?? "";
  const sb = supabaseBrowser();

  const [st, setSt] = useState<MatchState | null>(null);
  const [error, setError] = useState("");
  const [board, setBoard] = useState<M.BoardState | null>(null);
  const [clockBase, setClockBase] = useState<{ ms: number; at: number; running: boolean }>({ ms: 0, at: 0, running: false });
  const [now, setNow] = useState(() => Date.now());
  const [connected, setConnected] = useState(true);
  const [cursors, setCursors] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [reactOpen, setReactOpen] = useState(false);
  // Notes float over the board for a few seconds, then clear.
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(""), 4000); return () => clearTimeout(t); }, [note]);
  const [announce, setAnnounce] = useState("");
  const [shake, setShake] = useState<number | null>(null);
  const [sweep, setSweep] = useState<Set<number>>(new Set());
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [rematchOffer, setRematchOffer] = useState<{ requestId: string; from: string } | null>(null);
  const [rematching, setRematching] = useState(false);
  const [finishAnyway, setFinishAnyway] = useState(false);
  const [h2h, setH2h] = useState<{ wins: number; losses: number; draws: number } | null>(null);
  const [reactions, setReactions] = useState<Record<string, { emoji: string; at: number }>>({});
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [cues, setCues] = useState<Record<string, Cue>>({});
  const [fog, setFog] = useState<{ until: number; by: string }>({ until: 0, by: "" });
  const [peek, setPeek] = useState<{ at: number; cells: Record<string, number> } | null>(null);
  const [usingPowerup, setUsingPowerup] = useState(false);
  const stretchSeen = useRef<Set<string>>(new Set());
  // The latest state, for realtime handlers that only need to read it (names, who is out).
  const stRef = useRef<MatchState | null>(null);
  stRef.current = st;
  const lastReact = useRef(0);
  const lastCursor = useRef(0);
  const prevMistakes = useRef<Record<string, number>>({});
  const prevStatus = useRef<string>("");

  const seq = useRef(0);
  const queue = useRef<{ cell: number; digit: number }[]>([]);
  const sending = useRef(false);
  const channel = useRef<RealtimeChannel | null>(null);
  const chatRef = useRef<RealtimeChannel | null>(null);
  const startsAtLocal = useRef(0);

  /** Each player's colour: "you" for yourself, then player 2-5 colours in join order. */
  const seatColour = useCallback((owner: string | null) => {
    if (!st || !owner || owner === me) return "var(--you)";
    const others = st.players.filter((x) => x.user_id !== me);
    return PLAYER_COLOURS[1 + others.findIndex((x) => x.user_id === owner)] ?? "var(--p2)";
  }, [st, me]);
  // Digits on the board: in versus the board is only ever yours.
  const colourOf = useCallback((owner: string | null) => (st?.match.mode === "versus" ? "var(--you)" : seatColour(owner)), [st?.match.mode, seatColour]);

  /** Load everything from the database: first load and every reconnect. */
  const load = useCallback(async () => {
    const t0 = Date.now();
    const { data, error } = await sb.rpc("match_state", { match_id: id });
    if (error) { setError(errorText(error)); return; }
    const d = data as MatchState;
    const latency = (Date.now() - t0) / 2;
    const offset = new Date(d.now).getTime() + latency - Date.now();
    startsAtLocal.current = new Date(d.match.starts_at).getTime() - offset;
    setSt(d);
    setClockBase({ ms: d.server_ms + latency, at: Date.now(), running: d.match.status === "playing" && !d.match.paused_at });
    const mine = d.players.find((p) => p.user_id === me);
    if (mine && queue.current.length === 0) seq.current = Math.max(seq.current, mine.last_seq);
    setBoard((prev) => rebuild(d, me, prev));
  }, [id, me, sb]);

  useEffect(() => { if (me) void load(); }, [me, load]);

  // Ticking clock and countdown.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 200); return () => clearInterval(t); }, []);

  // Heartbeat so the server knows we are still here.
  useEffect(() => {
    if (!st || st.match.status !== "playing") return;
    fire(sb.rpc("heartbeat", { match_id: id }));
    const t = setInterval(() => fire(sb.rpc("heartbeat", { match_id: id })), 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.match.status, id, sb]);

  // Fallback: read scores from the database every few seconds, so the strip never
  // depends on a realtime message arriving.
  useEffect(() => {
    if (!st || st.match.status !== "playing") return;
    const t = setInterval(async () => {
      const [{ data: players }, { data: m }] = await Promise.all([
        sb.from("match_players").select("user_id, correct_cells, mistakes, finished_ms, outcome, pauses_used").eq("match_id", id),
        sb.from("matches").select("status, paused_at, team_correct, team_mistakes").eq("id", id).maybeSingle(),
      ]);
      if (m && (m.status !== "playing" || Boolean(m.paused_at) !== Boolean(st.match.paused_at))) { void load(); return; }
      if (!players) return;
      setSt((x) => x && ({
        ...x,
        match: m ? { ...x.match, team_correct: m.team_correct, team_mistakes: m.team_mistakes } : x.match,
        players: x.players.map((p) => {
          const fresh = players.find((r) => r.user_id === p.user_id);
          // Never let a slower read undo a newer realtime update.
          return fresh ? { ...p, ...fresh, correct_cells: Math.max(p.correct_cells, fresh.correct_cells), mistakes: Math.max(p.mistakes, fresh.mistakes) } : p;
        }),
      }));
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.match.status, st?.match.paused_at, id, sb, load]);

  // Someone else's mistake: a sound, a red flash on their strikes, and a note.
  useEffect(() => {
    if (!st) return;
    for (const p of st.players) {
      const before = prevMistakes.current[p.user_id];
      prevMistakes.current[p.user_id] = p.mistakes;
      if (before === undefined || p.mistakes <= before || p.user_id === me || st.match.mode !== "versus") continue;
      sfx.otherWrong();
      setFlash((f) => ({ ...f, [p.user_id]: Date.now() }));
      setNote(`${p.username} made a mistake (${p.mistakes}/${st.match.mistake_limit})`);
      setAnnounce(`${p.username} made a mistake, ${p.mistakes} of ${st.match.mistake_limit}`);
    }
  }, [st, me]);

  // Versus with more than two: say when someone else is out but the race goes on.
  const prevOutcomes = useRef<Record<string, string | null>>({});
  useEffect(() => {
    if (!st) return;
    for (const p of st.players) {
      const before = prevOutcomes.current[p.user_id];
      prevOutcomes.current[p.user_id] = p.outcome;
      if (before !== null || !p.outcome || p.user_id === me || st.match.mode !== "versus" || st.match.status !== "playing") continue;
      const still = st.players.filter((x) => !x.outcome).length;
      const what = p.outcome === "left" ? `${p.username} left` : `${p.username} is out`;
      setNote(`${what}. ${still} still racing.`);
      setAnnounce(`${what}. ${still} still racing.`);
    }
  }, [st, me]);

  // Interactive: the final stretch. Everyone hears once when anyone still racing
  // is down to their last few cells.
  useEffect(() => {
    if (!st?.match.interactive || st.match.status !== "playing") return;
    for (const p of st.players) {
      const left = st.match.empty_cells - p.correct_cells;
      if (p.outcome || left >= STRETCH || stretchSeen.current.has(p.user_id)) continue;
      stretchSeen.current.add(p.user_id);
      // On a reload, don't replay alerts for stretches that started earlier.
      if (!prevStatus.current) continue;
      sfx.stretch();
      buzz([60, 80, 60]);
      const text = p.user_id === me ? "Final stretch! You're under 10 cells, and everyone knows it." : `Final stretch! ${p.username} is under 10 cells.`;
      setNote(text);
      setAnnounce(text);
    }
  }, [st, me]);

  // End of match sound.
  useEffect(() => {
    if (!st) return;
    const was = prevStatus.current;
    prevStatus.current = st.match.status;
    if (was === "playing" && st.match.status === "finished") {
      const won = st.match.mode === "versus" ? st.match.winner_id === me : st.match.result === "solved";
      (won ? sfx.solved : sfx.lost)();
      buzz(won ? [30, 60, 30] : 200);
    }
  }, [st, me]);

  // Realtime match channel.
  useEffect(() => {
    if (!me) return;
    let ch: RealtimeChannel | null = null;
    let chat: RealtimeChannel | null = null;
    let cancelled = false;
    let wasDown = false;
    const nameOf = (uid: string) => stRef.current?.players.find((pl) => pl.user_id === uid)?.username ?? "Someone";
    const bumpPowerups = (uid: string, n: number | ((was: number) => number)) =>
      setSt((x) => x && ({ ...x, players: x.players.map((pl) => (pl.user_id === uid ? { ...pl, powerup_count: typeof n === "number" ? n : n(pl.powerup_count ?? 0) } : pl)) }));
    (async () => {
      await sb.realtime.setAuth();
      if (cancelled) return;
      ch = sb.channel(`match:${id}`, { config: { private: true, broadcast: { self: false } } });
      ch.on("broadcast", { event: "move" }, ({ payload }) => {
        const p = payload as { cell: number; digit: number | null; by: string; correct: boolean; team_correct: number; team_mistakes: number };
        setSt((x) => x && ({ ...x, match: { ...x.match, team_correct: p.team_correct, team_mistakes: p.team_mistakes } }));
        if (p.by === me) return;
        if (!p.correct) { sfx.otherWrong(); return; }
        if (!p.digit) return;
        sfx.otherPlace();
        setBoard((b) => {
          if (!b) return b;
          const n = { ...b, values: b.values.slice(), check: b.check.slice(), owner: b.owner.slice(), notes: b.notes.slice() };
          n.values[p.cell] = p.digit!; n.check[p.cell] = "correct"; n.owner[p.cell] = p.by; n.notes[p.cell] = 0;
          return n;
        });
      });
      ch.on("broadcast", { event: "progress" }, ({ payload }) => {
        const p = payload as { user_id: string; correct_cells: number; mistakes: number; box?: number; streak?: number };
        setSt((x) => x && ({ ...x, players: x.players.map((pl) => (pl.user_id === p.user_id
          ? { ...pl, correct_cells: p.correct_cells, mistakes: p.mistakes, ...(p.streak !== undefined ? { streak: p.streak } : {}) } : pl)) }));
        // Interactive: where they are working, and how fast.
        if (p.box !== undefined && p.user_id !== me) {
          const at = Date.now();
          setCues((c) => ({ ...c, [p.user_id]: { ...c[p.user_id], box: p.box, boxAt: at, streak: p.streak, streakAt: at } }));
        }
      });
      ch.on("broadcast", { event: "milestone" }, ({ payload }) => {
        const p = payload as { user_id: string; units: { kind: "row" | "col" | "box"; n: number }[] };
        if (p.user_id === me || !p.units?.length) return;
        const what = unitsText(p.units);
        sfx.milestone();
        setCues((c) => ({ ...c, [p.user_id]: { ...c[p.user_id], milestone: what, milestoneAt: Date.now() } }));
        setAnnounce(`${nameOf(p.user_id)} finished ${what}`);
      });
      ch.on("broadcast", { event: "powerup_earned" }, ({ payload }) => {
        const p = payload as { user_id: string; count: number };
        if (p.user_id !== me) setNote(`${nameOf(p.user_id)} earned a power-up`);
        bumpPowerups(p.user_id, p.count);
      });
      ch.on("broadcast", { event: "fog" }, ({ payload }) => {
        const p = payload as { from: string; ms: number };
        const mine = stRef.current?.players.find((pl) => pl.user_id === me);
        if (p.from !== me && !mine?.outcome) {
          sfx.fog();
          setFog({ until: Date.now() + Math.min(15000, p.ms || 10000), by: nameOf(p.from) });
          setNote(`${nameOf(p.from)} fogged your notes`);
          setAnnounce(`${nameOf(p.from)} fogged your notes for 10 seconds`);
        }
        if (p.from !== me) bumpPowerups(p.from, (n) => Math.max(0, n - 1));
      });
      ch.on("broadcast", { event: "peeked" }, ({ payload }) => {
        const p = payload as { from: string };
        if (p.from === me) return;
        setNote(`${nameOf(p.from)} peeked at everyone's progress`);
        bumpPowerups(p.from, (n) => Math.max(0, n - 1));
      });
      // Players talk to each other on a separate topic; only the server sends on match:<id>.
      chat = sb.channel(`match:${id}:chat`, { config: { private: true, broadcast: { self: false } } });
      chat.on("broadcast", { event: "react" }, ({ payload }) => {
        const p = payload as { user_id: string; emoji: string };
        if (!REACTIONS.some((r) => r.emoji === p.emoji)) return;
        sfx.reaction();
        setReactions((r) => ({ ...r, [p.user_id]: { emoji: p.emoji, at: Date.now() } }));
      });
      chat.on("broadcast", { event: "cursor" }, ({ payload }) => {
        const p = payload as { user_id: string; cell: number };
        if (typeof p.cell === "number" && p.cell >= 0 && p.cell < 81) setCursors((c) => ({ ...c, [p.user_id]: p.cell }));
      });
      chat.subscribe();
      chatRef.current = chat;
      ch.on("broadcast", { event: "rematch_offer" }, ({ payload }) => {
        const p = payload as { request_id: string; from: string };
        if (p.from === me) return;
        sfx.request();
        setRematchOffer({ requestId: p.request_id, from: p.from });
      });
      for (const ev of ["paused", "resumed", "player_left", "player_out", "player_back", "match_ended", "match_started"]) {
        ch.on("broadcast", { event: ev }, () => void load());
      }
      ch.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnected(true);
          if (wasDown) void load();
          wasDown = false;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConnected(false);
          wasDown = true;
        }
      });
      channel.current = ch;
    })();
    const offline = () => setConnected(false);
    const online = () => { setConnected(true); void sb.rpc("heartbeat", { match_id: id }).then(() => load()); };
    // Coming back to the tab (or unlocking the phone): say we're here and catch up at once,
    // instead of waiting for a slowed-down timer.
    const visible = () => { if (!document.hidden) online(); };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      cancelled = true;
      channel.current = null;
      chatRef.current = null;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
      if (ch) void sb.removeChannel(ch);
      if (chat) void sb.removeChannel(chat);
    };
  }, [id, me, sb, load]);

  // Head-to-head once a 1-on-1 versus match ends.
  useEffect(() => {
    if (!st || st.match.mode !== "versus" || st.match.status !== "finished" || st.players.length !== 2) return;
    const opp = st.players.find((p) => p.user_id !== me);
    (async () => {
      const { data } = await sb.rpc("player_stats");
      const row = (data?.head_to_head ?? []).find((r: { opponent_id: string }) => r.opponent_id === opp?.user_id);
      if (row) setH2h({ wins: row.wins, losses: row.losses, draws: row.draws });
    })();
  }, [st?.match.status, st, me, sb]);

  const match = st?.match;
  const countdown = match ? Math.ceil((startsAtLocal.current - now) / 1000) : 0;
  const finished = match?.status === "finished";
  const paused = Boolean(match?.paused_at);
  const meP = st?.players.find((p) => p.user_id === me);
  const iAmDone = Boolean(meP?.outcome && meP.outcome !== "dropped");
  const canPlay = Boolean(match && !finished && !paused && countdown <= 0 && !iAmDone) || finishAnyway;
  useWakeLock(Boolean(match && !finished));
  const elapsed = clockBase.running ? clockBase.ms + (now - clockBase.at) : clockBase.ms;
  const solution = useMemo(() => (st?.solution ? [...st.solution].map(Number) : null), [st?.solution]);

  // 3, 2, 1, go.
  const lastCount = useRef<number | null>(null);
  useEffect(() => {
    if (!match || finished) return;
    const prev = lastCount.current;
    lastCount.current = countdown;
    if (prev === null || prev === countdown) return;
    if (countdown >= 1 && countdown <= 3) sfx.countdown();
    else if (countdown <= 0 && prev >= 1) sfx.go();
  }, [countdown, match, finished]);

  // Reactions fade after a few seconds.
  useEffect(() => {
    const live = Object.values(reactions).some((r) => now - r.at < 3000);
    if (!live && Object.keys(reactions).length) setReactions({});
  }, [now, reactions]);

  const react = (emoji: string) => {
    if (Date.now() - lastReact.current < 1500 || !chatRef.current) return;
    lastReact.current = Date.now();
    void chatRef.current.send({ type: "broadcast", event: "react", payload: { user_id: me, emoji } });
    setReactions((r) => ({ ...r, [me]: { emoji, at: Date.now() } }));
    sfx.reaction();
  };

  // Send queued moves in order; retry on network failure.
  const pump = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      while (queue.current.length) {
        const mv = queue.current[0];
        const mySeq = seq.current + 1;
        const { data, error } = await sb.rpc("submit_move", { match_id: id, seq: mySeq, cell: mv.cell, digit: mv.digit });
        if (error) {
          if (error.message === "seq_out_of_order") {
            // The server already has a newer move from us (e.g. an answer lost on a bad network).
            // Take its count, and drop the move if it already landed.
            const { data: d } = await sb.rpc("match_state", { match_id: id });
            const state = d as MatchState | null;
            const mine = state?.players.find((p) => p.user_id === me);
            if (!state || !mine) { await new Promise((r) => setTimeout(r, 1500)); continue; }
            const landed = state.moves.some((x) => x.user_id === me && x.seq > seq.current && x.cell === mv.cell && x.digit === mv.digit);
            seq.current = mine.last_seq;
            if (landed) { queue.current.shift(); await load(); }
            continue;
          }
          if (error.message === "player_done") {
            // Dropped from a co-op game while away: a heartbeat lets us back in.
            await sb.rpc("heartbeat", { match_id: id });
            const { data: d } = await sb.rpc("match_state", { match_id: id });
            const back = (d as MatchState | null)?.players.find((p) => p.user_id === me && !p.outcome);
            if (back) continue;
          }
          if (/fetch|network|Failed/i.test(error.message)) { setConnected(false); await new Promise((r) => setTimeout(r, 1500)); continue; }
          queue.current.shift();
          setBoard((b) => b && M.setCheck(b, mv.cell, "none"));
          setNote(errorText(error));
          continue;
        }
        seq.current = mySeq;
        queue.current.shift();
        setConnected(true);
        const r = data as { correct: boolean; locked?: boolean; by?: string; digit?: number; mistakes: number; finished?: boolean; earned?: Powerup | null; powerups?: Powerup[] };
        if (r.locked) {
          setBoard((b) => {
            if (!b) return b;
            const n = { ...b, values: b.values.slice(), check: b.check.slice(), owner: b.owner.slice() };
            if (r.digit) { n.values[mv.cell] = r.digit; n.check[mv.cell] = "correct"; }
            return n;
          });
          if (r.by) setNote(`${r.by} placed ${r.digit} here first`);
          void load();
          continue;
        }
        setBoard((b) => b && (b.values[mv.cell] === mv.digit ? M.setCheck(b, mv.cell, r.correct ? "correct" : "wrong") : b));
        if (!r.correct) {
          if (!(match && r.mistakes >= match.mistake_limit)) sfx.wrong();
          buzz(80);
          setFlash((f) => ({ ...f, [me]: Date.now() }));
          setShake(null); requestAnimationFrame(() => setShake(mv.cell));
          setAnnounce(`Mistake, ${r.mistakes} of ${match?.mistake_limit}`);
        } else {
          setAnnounce(`${mv.digit} placed, correct`);
          setBoard((b) => {
            if (!b) return b;
            const swept = new Set<number>();
            for (const u of CELL_UNITS[mv.cell]) if (UNITS[u].every((c) => b.check[c] === "correct" || b.givens[c])) UNITS[u].forEach((c) => swept.add(c));
            if (swept.size) { setSweep(new Set()); requestAnimationFrame(() => setSweep(swept)); }
            if (!r.finished) (swept.size ? sfx.unit : sfx.correct)();
            return b;
          });
        }
        if (r.earned && !r.finished) {
          sfx.powerup();
          setNote(`Box done. You earned ${r.earned === "fog" ? "Fog" : "Peek"}!`);
          setAnnounce(`You earned the ${r.earned} power-up`);
        }
        if (r.powerups) {
          const held = r.powerups;
          setSt((x) => x && ({ ...x, players: x.players.map((p) => (p.user_id === me ? { ...p, powerups: held, powerup_count: held.length } : p)) }));
        }
        setSt((x) => {
          if (!x) return x;
          if (x.match.mode === "coop") return { ...x, match: { ...x.match, team_mistakes: r.mistakes, team_correct: x.match.team_correct + (r.correct ? 1 : 0) } };
          return { ...x, players: x.players.map((p) => (p.user_id === me ? { ...p, mistakes: r.mistakes, correct_cells: p.correct_cells + (r.correct ? 1 : 0) } : p)) };
        });
        if (r.finished || (match && r.mistakes >= match.mistake_limit)) void load();
      }
    } finally {
      sending.current = false;
    }
  }, [id, sb, load, me, match]);

  const [activeDigit, pressDigit] = useActiveDigit(board, settings.highlightSame);

  const onDigit = useCallback((d: number, forceNote = false) => {
    if (board && canPlay) pressDigit(d);
    if (!board || !canPlay) return;
    setNote("");
    if (board.notesMode || forceNote) { const n = M.toggleNote(board, d, true); if (n) { setBoard(n); sfx.note(); } return; }
    const cell = board.selected;
    const n = M.place(board, d, { autoClean: settings.autoClean, lockCorrect: true, owner: me });
    if (!n || cell === null) return;
    if (finishAnyway && solution) {
      setBoard(M.setCheck(n, cell, solution[cell] === d ? "correct" : "wrong"));
      return;
    }
    setBoard(M.setCheck(n, cell, "pending"));
    sfx.tap();
    queue.current.push({ cell, digit: d });
    void pump();
  }, [board, canPlay, settings.autoClean, me, pump, finishAnyway, solution]);

  const select = useCallback((c: number) => {
    setBoard((b) => (b ? { ...b, selected: c } : b));
    // Cursors are throttled so a held arrow key can't flood the channel.
    if (st?.match.mode === "coop" && chatRef.current && Date.now() - lastCursor.current > 80) {
      lastCursor.current = Date.now();
      void chatRef.current.send({ type: "broadcast", event: "cursor", payload: { user_id: me, cell: c } });
    }
  }, [st?.match.mode, me]);

  const erase = () => { if (board && canPlay) { const n = M.erase(board, true); if (n && board.check[board.selected!] !== "pending") setBoard(n); } };
  const undo = () => {
    if (!board || !canPlay) return;
    // Undo never takes back a move the server has judged; it only steps back local notes and wrong digits.
    const last = board.history[board.history.length - 1];
    if (last && last.cells.some((x) => board.check[x.cell] === "correct" || board.check[x.cell] === "pending")) return;
    const r = M.undo(board);
    if (r) setBoard(r.state);
  };

  useKeyboard({
    move: (dr, dc) => { if (board) select(M.moveSelection(board, dr, dc)); },
    digit: (d, shift) => onDigit(d, shift),
    toggleNotes: () => setBoard((b) => (b ? { ...b, notesMode: !b.notesMode } : b)),
    erase, undo,
  });

  // Save notes locally so a reload keeps them.
  useEffect(() => { if (board) sessionStorage.setItem(`nines-notes-${id}`, JSON.stringify(board.notes)); }, [board, id]);

  if (error) return <main className="page"><h1>Can't open this match</h1><p className="muted">{error}</p></main>;
  if (!st || !board || !match) return <main className={s.screen} />;

  const others = st.players.filter((p) => p.user_id !== me);
  const opp = others[0];
  const versus = match.mode === "versus";
  const duel = st.players.length === 2;
  const cursorList: Cursor[] = versus ? [] : others
    .filter((p) => cursors[p.user_id] !== undefined && !p.outcome)
    .map((p) => ({ cell: cursors[p.user_id], colour: colourOf(p.user_id) ?? "var(--p2)", initial: p.username[0] }));

  const leave = async () => {
    setConfirmLeave(false);
    if (!finished) await sb.rpc("forfeit_match", { match_id: id });
    router.push("/");
  };
  const resign = async () => {
    setConfirmResign(false);
    const { error } = await sb.rpc("resign_match", { match_id: id });
    if (error) setNote(errorText(error));
    void load();
  };
  const rematch = async () => {
    if (rematching) return;
    setRematching(true);
    const { data, error } = await sb.rpc("rematch", { match_id: id });
    setRematching(false);
    if (error) setNote(errorText(error)); else router.push(`/lobby/${data}`);
  };

  const spendPowerup = async (kind: Powerup) => {
    if (usingPowerup) return;
    setUsingPowerup(true);
    const { data, error } = await sb.rpc("use_powerup", { match_id: id, kind });
    setUsingPowerup(false);
    if (error) { setNote(errorText(error)); void load(); return; }
    const r = data as { powerups: Powerup[]; peek?: { user_id: string; correct_cells: number }[] };
    setSt((x) => x && ({ ...x, players: x.players.map((p) => (p.user_id === me ? { ...p, powerups: r.powerups, powerup_count: r.powerups.length } : p)) }));
    if (kind === "fog") { sfx.reaction(); setNote(others.filter((p) => !p.outcome).length > 1 ? "Fog sent. Everyone's notes are blurred for 10 seconds." : "Fog sent. Their notes are blurred for 10 seconds."); }
    else {
      sfx.reaction();
      setPeek({ at: Date.now(), cells: Object.fromEntries((r.peek ?? []).map((p) => [p.user_id, p.correct_cells])) });
      setAnnounce((r.peek ?? []).map((p) => `${st.players.find((x) => x.user_id === p.user_id)?.username}: ${match.empty_cells - p.correct_cells} cells left`).join(". "));
    }
  };

  let cover: React.ReactNode = null;
  if (countdown > 0 && !finished) {
    cover = (<><p className="overline">Starting in</p><p style={{ fontSize: 64, lineHeight: 1, fontWeight: 600 }} className="tabular" aria-live="assertive">{countdown}</p></>);
  } else if (paused && !finished) {
    cover = (<><h2>Paused</h2><p className="muted">Resumes automatically after 2 minutes.</p><button className="btn btn-primary" onClick={() => sb.rpc("resume_match", { match_id: id }).then(() => load())}>Resume</button></>);
  } else if (iAmDone && !finished) {
    cover = (<><h2>{meP?.outcome === "left" ? "You left" : versus ? "You're out" : "Out of mistakes"}</h2><p className="muted">The others are still playing. You can watch the race until it ends.</p><button className="btn" onClick={() => router.push("/")}>Home</button></>);
  }
  const showResults = finished && !finishAnyway;
  const offerFrom = rematchOffer ? st.players.find((p) => p.user_id === rematchOffer.from)?.username ?? "Your opponent" : null;
  const canAct = !showResults && !(iAmDone && !finished);

  // Interactive cues for the opponents' rows and the board.
  const recent = (at: number | undefined, ms: number) => at !== undefined && now - at < ms;
  const peeking = Boolean(peek && now - peek.at < PEEK_MS);
  const live = Boolean(match.interactive && !finished);
  const ghosts = live ? others.filter((p) => !p.outcome && cues[p.user_id]?.box !== undefined && recent(cues[p.user_id].boxAt, GHOST_MS))
    .map((p) => ({ box: cues[p.user_id].box!, colour: seatColour(p.user_id) })) : [];
  const fogged = fog.until > now && !finished;
  const myPowerups = (meP?.powerups ?? []) as Powerup[];
  const cueText = (p: Player) => {
    const c = cues[p.user_id];
    if (!c?.milestone) return "Warming up";
    const ago = Math.round((now - (c.milestoneAt ?? now)) / 1000);
    return ago < 5 ? `Just finished ${c.milestone}` : `Finished ${c.milestone} · ${ago < 60 ? `${ago}s` : `${Math.floor(ago / 60)}m`} ago`;
  };

  const timeLimitMs = !versus && match.time_limit_min ? match.time_limit_min * 60000 : undefined;
  const conflicts = M.conflictCells(board);

  return (
    <main className={s.screen}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <button className={s.iconBtn} onClick={() => (finished ? router.push("/") : setConfirmLeave(true))} aria-label="Leave match"><BackIcon /></button>
          <span className={s.title}>{match.chaos ? "Chaos" : versus ? "Versus" : "Co-op"}<span className={s.titleLevel}> · {LEVEL[match.difficulty]}</span></span>
          <span className="sr-only">, {LEVEL[match.difficulty]}</span>
        </div>
        <Clock ms={finished && !finishAnyway ? Math.max(...st.players.map((p) => p.finished_ms ?? 0), 0) || elapsed : elapsed} limitMs={timeLimitMs} className={s.topClock} />
        <div className={s.topRight}>
          {versus && !finished && !iAmDone && countdown <= 0 && (
            <button className={s.iconBtn} onClick={() => setConfirmResign(true)}><FlagIcon /><span>Resign</span></button>
          )}
          {!versus && !finished && countdown <= 0 && (
            <button className={s.iconBtn} disabled={paused || (meP?.pauses_used ?? 0) >= 3} aria-label={`Pause for everyone, ${3 - (meP?.pauses_used ?? 0)} left`}
              onClick={async () => { const { error } = await sb.rpc("pause_match", { match_id: id }); if (error) setNote(errorText(error)); void load(); }}>
              <PauseIcon />
            </button>
          )}
        </div>
      </header>
      {!connected && <div className={s.banner} role="status" style={{ marginBottom: 8 }}>Reconnecting…</div>}
      <div className={s.body}>
        <div className={s.boardCol}>
          <Board
            state={board}
            onSelect={select}
            highlightPeers={settings.highlightPeers}
            highlightSame={settings.highlightSame}
            activeDigit={activeDigit}
            conflicts={conflicts}
            colourOf={colourOf}
            cursors={cursorList}
            shakeCell={shake}
            sweepCells={sweep}
            largeDigits={settings.largeDigits}
            ghosts={ghosts}
            fogNotes={fogged}
            cover={cover}
          />
          {reactOpen && !finished ? (
            <div className={s.reactions} role="group" aria-label="Send a reaction">
              {REACTIONS.map((r) => (
                <button key={r.emoji} type="button" className={s.reactBtn} onClick={() => { react(r.emoji); setReactOpen(false); }} aria-label={`Send ${r.label}`} title={r.label}>{r.emoji}</button>
              ))}
            </div>
          ) : note && !cover ? <div key={note} className={s.boardNote} role="status">{note}</div> : null}
        </div>
        <div className={s.side}>
          {showResults && <Results st={st} me={me} h2h={h2h} onRematch={rematch} onHome={() => router.push("/")} offerFrom={offerFrom} rematching={rematching}
            onFinish={versus && meP?.outcome !== "won" ? () => setFinishAnyway(true) : undefined} />}
          <div className={s.strip} aria-label="Players">
            {versus ? (
              <>
                {[...(meP ? [meP] : []), ...others].map((p) => {
                  const them = p.user_id !== me;
                  // Interactive: opponents' exact progress stays hidden (a peek shows it for a moment).
                  const hide = live && them && !(peeking && peek!.cells[p.user_id] !== undefined);
                  return (
                  <PlayerBar key={p.user_id} name={p.user_id === me ? "You" : p.username} badge={p.username} colour={p.badge_colour} fill={seatColour(p.user_id)}
                    value={peeking && them && peek!.cells[p.user_id] !== undefined ? peek!.cells[p.user_id] : p.correct_cells}
                    total={match.empty_cells} mistakes={p.mistakes} limit={match.mistake_limit} compact={st.players.length >= 3}
                    hidden={hide} cue={hide ? cueText(p) : undefined} peeked={live && them && !hide}
                    flame={live && !p.outcome && them && (p.streak ?? 0) >= FLAME_AT && recent(cues[p.user_id]?.streakAt, STREAK_MS)}
                    stretch={live && !p.outcome && match.empty_cells - p.correct_cells < STRETCH}
                    powerups={match.chaos && them && !p.outcome ? p.powerup_count ?? 0 : 0}
                    status={!finished && p.outcome === "left" ? "left" : !finished && p.outcome === "lost" ? "out" : undefined}
                    flash={Boolean(flash[p.user_id] && now - flash[p.user_id] < 1200)} reaction={reactions[p.user_id] && now - reactions[p.user_id].at < 3000 ? reactions[p.user_id].emoji : undefined} />
                  );
                })}
              </>
            ) : (
              <>
                <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                  {st.players.map((p) => (
                    <span key={p.user_id} className="row" style={{ gap: 6, fontSize: 14, opacity: p.outcome === "left" ? 0.4 : 1, position: "relative" }}>
                      <span className="badge" style={{ background: colourOf(p.user_id), width: 24, height: 24, fontSize: 11 }}>{p.username[0]}</span>
                      {p.user_id === me ? "You" : p.username}
                      {reactions[p.user_id] && now - reactions[p.user_id].at < 3000 && <span className={s.bubble} aria-live="polite">{reactions[p.user_id].emoji}</span>}
                    </span>
                  ))}
                </div>
                <div className={s.meta}>
                  <span className="tabular">{match.team_correct} / {match.empty_cells} cells</span>
                  <MistakeCounter mistakes={match.team_mistakes} limit={match.mistake_limit} />
                </div>
              </>
            )}
          </div>
          {fogged && <div className={`${s.banner} ${s.fogBanner}`} role="status">{fog.by} fogged your notes. They clear in {Math.ceil((fog.until - now) / 1000)}s</div>}
          {match.chaos && !finished && countdown <= 0 && !iAmDone && (
            <div className={s.powerups} role="group" aria-label="Power-ups">
              {(["fog", "peek"] as const).map((k) => {
                const n = myPowerups.filter((x) => x === k).length;
                return (
                  <button key={k} type="button" className={s.powerBtn} title={k === "fog" ? "Blur everyone else's notes for 10 seconds" : "See exactly how far everyone is, for 6 seconds"} disabled={!n || usingPowerup || paused} onClick={() => spendPowerup(k)}
                    aria-label={`${k === "fog" ? "Fog: blur everyone else's notes for 10 seconds" : "Peek: see exactly how far everyone is"}, ${n} held`}>
                    {k === "fog" ? <FogIcon /> : <EyeIcon />}<strong>{k === "fog" ? "Fog" : "Peek"}</strong> <span className="tabular">×{n}</span>
                  </button>
                );
              })}
              {!myPowerups.length && <p className={s.powerHint}>Finish a box to earn a power-up.</p>}
            </div>
          )}
          {canAct && (
            <div className={`${s.controls} ${countdown > 0 && !finished ? s.waiting : ""}`}>
              <ToolBar notesMode={board.notesMode} onUndo={undo} onErase={erase} onNotes={() => setBoard({ ...board, notesMode: !board.notesMode })}
                onReact={!finished && countdown <= 0 ? () => setReactOpen((o) => !o) : undefined} reactOpen={reactOpen} />
              <NumberPad active={activeDigit} remaining={M.remaining(board)} notesMode={board.notesMode} onDigit={(d) => onDigit(d)} />
            </div>
          )}
        </div>
      </div>
      {confirmLeave && (
        <Sheet label="Leave match" onClose={() => setConfirmLeave(false)}>
          <h2>Leave match?</h2>
          <p className="muted">{versus ? (duel ? "This counts as a loss, unless the match is less than 30 seconds old." : "You'll be out of the race, and the others play on.") : "The others can finish without you, and you can't come back."}</p>
          <button className="btn btn-primary btn-block" onClick={() => setConfirmLeave(false)} autoFocus>Keep playing</button>
          <button className="btn btn-danger btn-block" onClick={leave}>Leave</button>
        </Sheet>
      )}
      {confirmResign && (
        <Sheet label="Resign" onClose={() => setConfirmResign(false)}>
          <h2>Resign this match?</h2>
          <p className="muted">{duel ? `${opp?.username ?? "Your opponent"} wins, and it counts as a loss for you.` : "You'll be out of the race, and it counts as a loss for you. The others play on."} You'll stay here to see the result and can ask for a rematch.</p>
          <button className="btn btn-primary btn-block" onClick={() => setConfirmResign(false)} autoFocus>Keep playing</button>
          <button className="btn btn-danger btn-block" onClick={resign}>Resign</button>
        </Sheet>
      )}
      <div className="sr-only" aria-live="polite">{announce}</div>
    </main>
  );
}

const REACTIONS = [
  { emoji: "👏", label: "Nice" },
  { emoji: "😮", label: "Whoa" },
  { emoji: "😅", label: "Close one" },
  { emoji: "🔥", label: "On fire" },
  { emoji: "⏱️", label: "Hurry up" },
  { emoji: "🤝", label: "Good game" },
];

function PlayerBar(p: {
  name: string; badge: string; colour: number; fill: string; value: number; total: number; mistakes: number; limit: number;
  status?: "left" | "out"; compact?: boolean; flash?: boolean; reaction?: string;
  /** Interactive: hide the exact progress and show the latest cue instead. */
  hidden?: boolean; cue?: string; peeked?: boolean; flame?: boolean; stretch?: boolean; powerups?: number;
}) {
  return (
    <div className={`${s.player} ${p.compact ? s.playerCompact : ""}`} style={{ position: "relative", opacity: p.status ? 0.55 : 1 }}>
      <Badge name={p.badge} colour={p.colour} size={p.compact ? 22 : 28} />
      <span>
        <strong>{p.name}</strong>{p.status ? ` · ${p.status}` : ""}
        {p.flame && <span className={s.flame} role="img" aria-label="on a streak" title="On a streak">🔥</span>}
        {p.stretch && <span className={s.stretch} title="Fewer than 10 cells left">Final stretch</span>}
        {p.powerups ? <span className={s.held} title={`Holding ${p.powerups} power-up${p.powerups === 1 ? "" : "s"}`}>⚡{p.powerups}</span> : null}
        {p.reaction && <span className={s.bubble}>{p.reaction}</span>}
      </span>
      <span className={`${s.strikes} ${p.flash ? s.strikesFlash : ""}`} aria-label={`${p.mistakes} of ${p.limit} mistakes`}>
        {Array.from({ length: p.limit }, (_, i) => (
          <span key={i} className={`${s.strike} ${i < p.mistakes ? s.strikeOn : ""}`} aria-hidden>✕</span>
        ))}
      </span>
      {p.hidden ? (
        <>
          <div className={`${s.bar} ${s.barHidden}`} aria-hidden />
          <span className={`muted ${s.cue}`}>{p.cue}</span>
        </>
      ) : (
        <>
          <div className={s.bar} aria-hidden><div className={s.barFill} style={{ width: `${(100 * p.value) / Math.max(1, p.total)}%`, background: p.fill }} /></div>
          <span className={`tabular muted ${s.cells}`}>{p.value} of {p.total} cells{p.peeked ? " (peek)" : ""}</span>
        </>
      )}
    </div>
  );
}

function Results({ st, me, h2h, onRematch, onHome, onFinish, offerFrom, rematching }: {
  st: MatchState; me: string; h2h: { wins: number; losses: number; draws: number } | null;
  onRematch: () => void; onHome: () => void; onFinish?: () => void; offerFrom?: string | null; rematching?: boolean;
}) {
  const m = st.match;
  const meP = st.players.find((p) => p.user_id === me);
  const winner = st.players.find((p) => p.user_id === m.winner_id);
  let headline = "";
  let detail = "";
  if (m.mode === "versus") {
    const duel = st.players.length === 2;
    if (m.result === "void") { headline = "Match voided"; detail = "It ended in the first 30 seconds, so it does not count."; }
    else if (m.result === "draw") headline = meP?.outcome === "draw" ? (duel ? "It's a draw" : "You tied for first") : "It's a draw at the top";
    else if (m.result === "resigned" && duel) headline = m.winner_id === me ? `${st.players.find((p) => p.user_id !== me)?.username ?? "Your opponent"} resigned. You win` : "You resigned";
    else if (m.winner_id === me) headline = duel || m.result !== "resigned" ? "You won" : "Last one standing. You win";
    else headline = `${winner?.username ?? "Your opponent"} won`;
    // Standings: winner first, then the most correct cells, then fewest mistakes.
    const ranked = [...st.players].sort((a, b) =>
      Number(b.user_id === m.winner_id) - Number(a.user_id === m.winner_id) || b.correct_cells - a.correct_cells || a.mistakes - b.mistakes);
    const line = (p: Player) => `${p.user_id === me ? "You" : p.username}: ${p.finished_ms ? formatTime(p.finished_ms) : `${p.correct_cells}/${m.empty_cells}`}${p.outcome === "left" ? " (left)" : ""}, ${p.mistakes} ${p.mistakes === 1 ? "mistake" : "mistakes"}`;
    if (m.result === "void") detail ||= ranked.map(line).join(" · ");
  } else {
    headline = m.result === "solved" ? `Solved in ${formatTime(meP?.finished_ms ?? 0)}` : m.result === "mistakes" ? "Out of mistakes" : m.result === "time" ? "Out of time" : "Game over";
    const placed: Record<string, number> = {};
    for (const mv of st.moves) if (mv.correct) placed[mv.user_id] = (placed[mv.user_id] ?? 0) + 1;
    detail = st.players.map((p) => `${p.user_id === me ? "You" : p.username} placed ${placed[p.user_id] ?? 0}`).join(" · ") + ` · ${m.team_mistakes} ${m.team_mistakes === 1 ? "mistake" : "mistakes"}`;
  }
  const order = [...st.players].sort((a, b) =>
    Number(b.user_id === m.winner_id) - Number(a.user_id === m.winner_id) || (a.finished_ms ?? 1e12) - (b.finished_ms ?? 1e12) || b.correct_cells - a.correct_cells || a.mistakes - b.mistakes);
  return (
    <div className={s.results} role="status">
      <div>
        <p className="overline">{modeName(m)} · {LEVEL[m.difficulty]}</p>
        <h1>{headline}</h1>
        {m.mode !== "versus" && detail && <p className="muted" style={{ fontSize: 14 }}>{detail}</p>}
        {m.result === "void" && <p className="muted" style={{ fontSize: 14 }}>{detail}</p>}
      </div>
      {m.mode === "versus" && m.result !== "void" && (
        <table className={s.standings} aria-label="Standings">
          <tbody>
            {order.map((p, i) => (
              <tr key={p.user_id} className={p.user_id === me ? s.meRow : undefined}>
                <td style={{ width: 24 }} className="muted">{i + 1}</td>
                <td>{p.user_id === me ? "You" : p.username}{p.outcome === "left" ? <span className="muted"> · left</span> : null}</td>
                <td>{p.finished_ms ? formatTime(p.finished_ms) : `${p.correct_cells}/${m.empty_cells}`}</td>
                <td className="muted" style={{ width: 56 }}>{p.mistakes} ✕</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {h2h && <p className="muted" style={{ fontSize: 14 }}>Head to head: {h2h.wins} {h2h.wins === 1 ? "win" : "wins"}, {h2h.losses} {h2h.losses === 1 ? "loss" : "losses"}{h2h.draws ? `, ${h2h.draws} ${h2h.draws === 1 ? "draw" : "draws"}` : ""}</p>}
      {offerFrom && <p role="status"><strong>{offerFrom} wants a rematch.</strong></p>}
      <button className="btn btn-primary btn-block" onClick={onRematch} disabled={rematching}>{offerFrom ? "Accept rematch" : "Rematch"}</button>
      <div className="row" style={{ gap: 8 }}>
        {onFinish && <button className="btn" style={{ flex: 1 }} onClick={onFinish}>Keep solving</button>}
        <button className="btn" style={{ flex: 1 }} onClick={onHome}>Home</button>
      </div>
    </div>
  );
}

/** Build the board from the rows this player may see. Keeps local notes and selection. */
function rebuild(d: MatchState, me: string, prev: M.BoardState | null): M.BoardState {
  const givens = [...d.match.givens].map(Number);
  const b = M.newBoard(givens);
  for (const mv of d.moves) {
    if (b.check[mv.cell] === "correct") continue;
    if (mv.correct || mv.user_id === me) {
      b.values[mv.cell] = mv.digit;
      b.check[mv.cell] = mv.correct ? "correct" : "wrong";
      b.owner[mv.cell] = mv.user_id;
    }
  }
  if (prev) {
    // Keep pending digits and local edits of cells the server has not judged.
    for (let c = 0; c < 81; c++) {
      if (b.check[c] === "correct") continue;
      if (prev.check[c] === "pending" || (prev.values[c] && prev.check[c] !== "correct")) {
        b.values[c] = prev.values[c]; b.check[c] = prev.check[c]; b.owner[c] = prev.owner[c];
      } else if (!prev.values[c] && b.check[c] === "wrong") {
        b.values[c] = 0; b.check[c] = "none"; // erased locally
      }
    }
    b.notes = prev.notes.map((n, c) => (b.values[c] ? 0 : n));
    b.selected = prev.selected;
    b.notesMode = prev.notesMode;
    b.history = prev.history;
  } else {
    try {
      const saved = JSON.parse(sessionStorage.getItem(`nines-notes-${d.match.id}`) ?? "null");
      if (Array.isArray(saved)) b.notes = saved.map((n: number, c: number) => (b.values[c] ? 0 : n));
    } catch {}
  }
  return b;
}

/** "row 3", "box 7", or "row 3 and box 7". */
function unitsText(units: { kind: "row" | "col" | "box"; n: number }[]): string {
  const words = units.map((u) => `${u.kind === "col" ? "column" : u.kind} ${u.n}`);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0];
}
