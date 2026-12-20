"use client";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Board, Cursor } from "@/components/Board";
import { Clock, formatTime, MistakeCounter, NumberPad, ToolBar } from "@/components/Controls";
import s from "@/components/Game.module.css";
import { BackIcon, FlagIcon, PauseIcon } from "@/components/Icons";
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

interface Player {
  user_id: string; username: string; badge_colour: number; colour: number;
  correct_cells: number; mistakes: number; finished_ms: number | null; outcome: string | null; pauses_used: number; last_seq: number;
}
interface MatchRow {
  id: string; mode: "versus" | "coop"; difficulty: string; mistake_limit: number; time_limit_min: number | null;
  givens: string; empty_cells: number; status: "playing" | "finished"; starts_at: string; ended_at: string | null;
  paused_at: string | null; winner_id: string | null; result: string | null; team_correct: number; team_mistakes: number;
}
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

  const colourOf = useCallback((owner: string | null) => {
    if (!st || !owner) return "var(--you)";
    if (st.match.mode === "versus") return "var(--you)";
    const p = st.players.find((x) => x.user_id === owner);
    if (owner === me) return "var(--you)";
    // Others get player 2-4 colours in join order, skipping "you".
    const others = st.players.filter((x) => x.user_id !== me);
    return PLAYER_COLOURS[1 + others.indexOf(p!)] ?? "var(--p2)";
  }, [st, me]);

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
        const p = payload as { user_id: string; correct_cells: number; mistakes: number };
        setSt((x) => x && ({ ...x, players: x.players.map((pl) => (pl.user_id === p.user_id ? { ...pl, ...p } : pl)) }));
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
      for (const ev of ["paused", "resumed", "player_left", "player_back", "match_ended", "match_started"]) {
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

  // Head-to-head once a versus match ends.
  useEffect(() => {
    if (!st || st.match.mode !== "versus" || st.match.status !== "finished") return;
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
        const r = data as { correct: boolean; locked?: boolean; by?: string; digit?: number; mistakes: number; finished?: boolean };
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

  let cover: React.ReactNode = null;
  if (countdown > 0 && !finished) {
    cover = (<><p className="overline">Starting in</p><p style={{ fontSize: 64, lineHeight: 1, fontWeight: 600 }} className="tabular" aria-live="assertive">{countdown}</p></>);
  } else if (paused && !finished) {
    cover = (<><h2>Paused</h2><p className="muted">Resumes automatically after 2 minutes.</p><button className="btn btn-primary" onClick={() => sb.rpc("resume_match", { match_id: id }).then(() => load())}>Resume</button></>);
  } else if (finished && !finishAnyway) {
    const offerFrom = rematchOffer ? st.players.find((p) => p.user_id === rematchOffer.from)?.username ?? "Your opponent" : null;
    cover = <Results st={st} me={me} h2h={h2h} onRematch={rematch} onHome={() => router.push("/")} offerFrom={offerFrom} rematching={rematching}
      onFinish={versus && meP?.outcome !== "won" ? () => setFinishAnyway(true) : undefined} />;
  } else if (iAmDone && !finished) {
    cover = (<><h2>{meP?.outcome === "left" ? "You left" : "Out of mistakes"}</h2><p className="muted">The others are still playing.</p><button className="btn" onClick={() => router.push("/")}>Home</button></>);
  }

  const timeLimitMs = !versus && match.time_limit_min ? match.time_limit_min * 60000 : undefined;
  const conflicts = M.conflictCells(board);

  return (
    <main className={s.screen}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <button className={s.iconBtn} onClick={() => (finished ? router.push("/") : setConfirmLeave(true))} aria-label="Leave match"><BackIcon /></button>
          <span className={s.title}>{versus ? "Versus" : "Co-op"} · {LEVEL[match.difficulty]}</span>
        </div>
        <Clock ms={finished && !finishAnyway ? Math.max(...st.players.map((p) => p.finished_ms ?? 0), 0) || elapsed : elapsed} limitMs={timeLimitMs} className={s.topClock} />
        <div className={s.topRight}>
          {versus && !finished && !iAmDone && countdown <= 0 && (
            <button className={s.iconBtn} onClick={() => setConfirmResign(true)} aria-label="Resign"><FlagIcon /></button>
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
            cover={cover}
          />
        </div>
        <div className={s.side}>
          <div className={s.sideClock}><Clock ms={elapsed} limitMs={timeLimitMs} /></div>
          <div className={s.strip} aria-label="Players">
            {versus ? (
              <>
                <PlayerBar name="You" badge={profile!.username} colour={profile!.badge_colour} fill="var(--you)" value={meP?.correct_cells ?? 0} total={match.empty_cells} mistakes={meP?.mistakes ?? 0} limit={match.mistake_limit}
                  flash={Boolean(flash[me] && now - flash[me] < 1200)} reaction={reactions[me] && now - reactions[me].at < 3000 ? reactions[me].emoji : undefined} />
                {opp && <PlayerBar name={opp.username} badge={opp.username} colour={opp.badge_colour} fill="var(--p2)" value={opp.correct_cells} total={match.empty_cells} mistakes={opp.mistakes} limit={match.mistake_limit} left={opp.outcome === "left"}
                  flash={Boolean(flash[opp.user_id] && now - flash[opp.user_id] < 1200)} reaction={reactions[opp.user_id] && now - reactions[opp.user_id].at < 3000 ? reactions[opp.user_id].emoji : undefined} />}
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
          {note && <div className={s.banner} role="status">{note}</div>}
          {!finished && countdown <= 0 && (
            <div className={s.reactions} role="group" aria-label="Send a reaction">
              {REACTIONS.map((r) => (
                <button key={r.emoji} type="button" className={s.reactBtn} onClick={() => react(r.emoji)} aria-label={`Send ${r.label}`} title={r.label}>{r.emoji}</button>
              ))}
            </div>
          )}
          <ToolBar notesMode={board.notesMode} onUndo={undo} onErase={erase} onNotes={() => setBoard({ ...board, notesMode: !board.notesMode })} />
          <NumberPad active={activeDigit} remaining={M.remaining(board)} notesMode={board.notesMode} onDigit={(d) => onDigit(d)} />
        </div>
      </div>
      {confirmLeave && (
        <Sheet label="Leave match" onClose={() => setConfirmLeave(false)}>
          <h2>Leave match?</h2>
          <p className="muted">{versus ? "This counts as a loss, unless the match is less than 30 seconds old." : "The others can finish without you, and you can't come back."}</p>
          <button className="btn btn-primary btn-block" onClick={leave}>Leave</button>
          <button className="btn btn-block" onClick={() => setConfirmLeave(false)} autoFocus>Keep playing</button>
        </Sheet>
      )}
      {confirmResign && (
        <Sheet label="Resign" onClose={() => setConfirmResign(false)}>
          <h2>Resign this match?</h2>
          <p className="muted">{opp?.username ?? "Your opponent"} wins, and it counts as a loss for you. You'll stay here to see the result and can ask for a rematch.</p>
          <button className="btn btn-primary btn-block" onClick={resign}>Resign</button>
          <button className="btn btn-block" onClick={() => setConfirmResign(false)} autoFocus>Keep playing</button>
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

function PlayerBar(p: { name: string; badge: string; colour: number; fill: string; value: number; total: number; mistakes: number; limit: number; left?: boolean; flash?: boolean; reaction?: string }) {
  return (
    <div className={s.player} style={{ position: "relative" }}>
      <Badge name={p.badge} colour={p.colour} size={28} />
      <span><strong>{p.name}</strong>{p.left ? " · left" : ""}{p.reaction && <span className={s.bubble}>{p.reaction}</span>}</span>
      <span className={`${s.strikes} ${p.flash ? s.strikesFlash : ""}`} aria-label={`${p.mistakes} of ${p.limit} mistakes`}>
        {Array.from({ length: p.limit }, (_, i) => (
          <span key={i} className={`${s.strike} ${i < p.mistakes ? s.strikeOn : ""}`} aria-hidden>✕</span>
        ))}
      </span>
      <div className={s.bar} aria-hidden><div className={s.barFill} style={{ width: `${(100 * p.value) / Math.max(1, p.total)}%`, background: p.fill }} /></div>
      <span className="tabular muted" style={{ gridColumn: "1 / -1", fontSize: 12, marginTop: -4 }}>{p.value} of {p.total} cells</span>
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
    if (m.result === "void") { headline = "Match voided"; detail = "It ended in the first 30 seconds, so it does not count."; }
    else if (m.result === "draw") headline = "It's a draw";
    else if (m.result === "resigned") headline = m.winner_id === me ? `${st.players.find((p) => p.user_id !== me)?.username ?? "Your opponent"} resigned. You win` : "You resigned";
    else if (m.winner_id === me) headline = "You won";
    else headline = `${winner?.username ?? "Your opponent"} won`;
    detail ||= st.players.map((p) => `${p.user_id === me ? "You" : p.username}: ${p.finished_ms ? formatTime(p.finished_ms) : `${p.correct_cells}/${m.empty_cells}`}${p.outcome === "left" ? " (left)" : ""}, ${p.mistakes} ${p.mistakes === 1 ? "mistake" : "mistakes"}`).join(" · ");
  } else {
    headline = m.result === "solved" ? `Solved in ${formatTime(meP?.finished_ms ?? 0)}` : m.result === "mistakes" ? "Out of mistakes" : m.result === "time" ? "Out of time" : "Game over";
    const placed: Record<string, number> = {};
    for (const mv of st.moves) if (mv.correct) placed[mv.user_id] = (placed[mv.user_id] ?? 0) + 1;
    detail = st.players.map((p) => `${p.user_id === me ? "You" : p.username} placed ${placed[p.user_id] ?? 0}`).join(" · ") + ` · ${m.team_mistakes} ${m.team_mistakes === 1 ? "mistake" : "mistakes"}`;
  }
  return (
    <>
      <p className="overline">{m.mode === "versus" ? "Versus" : "Co-op"} · {LEVEL[m.difficulty]}</p>
      <h1>{headline}</h1>
      <p className="muted" style={{ maxWidth: 360 }}>{detail}</p>
      {h2h && <p className="muted">Head to head: {h2h.wins}–{h2h.losses}{h2h.draws ? `–${h2h.draws}` : ""}</p>}
      {offerFrom && <p role="status"><strong>{offerFrom} wants a rematch.</strong></p>}
      <button className="btn btn-primary" onClick={onRematch} disabled={rematching} autoFocus>{offerFrom ? "Accept rematch" : "Rematch"}</button>
      {onFinish && <button className="btn" onClick={onFinish}>Finish anyway</button>}
      <button className="btn btn-text" onClick={onHome}>Home</button>
    </>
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
