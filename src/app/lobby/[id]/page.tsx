"use client";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { formatTime } from "@/components/Controls";
import { SignInGate } from "@/components/SignInGate";
import { errorText } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { fire, supabaseBrowser } from "@/lib/supabase/client";
import { LEVELS } from "@/game/levels";
import { modeName } from "@/game/modes";

interface Lobby {
  id: string; mode: string; interactive: boolean; chaos: boolean; difficulty: string; mistake_limit: number; time_limit_min: number | null;
  status: string; match_id: string | null; expires_at: string; from_id: string;
  sender: { username: string; badge_colour: number };
  match_invitees: { user_id: string; response: string; profiles: { username: string; badge_colour: number } }[];
}
const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));
const RESPONSE: Record<string, string> = { waiting: "Waiting", joined: "Joined", declined: "Declined" };

function LobbyView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { profile } = useSession();
  const bump = useSession((s) => s.lobbyVersion[id] ?? 0);
  const [lobby, setLobby] = useState<Lobby | null | "gone">(null);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  const sb = supabaseBrowser();

  const load = useCallback(async () => {
    const { data } = await sb.from("match_requests")
      .select("id, mode, interactive, chaos, difficulty, mistake_limit, time_limit_min, status, match_id, expires_at, from_id, sender:profiles!match_requests_from_id_fkey(username, badge_colour), match_invitees(user_id, response, profiles(username, badge_colour))")
      .eq("id", id).maybeSingle();
    setLobby((data as unknown as Lobby) ?? "gone");
  }, [id, sb]);

  useEffect(() => { void load(); }, [load, bump]);
  // Fallback poll in case a realtime message is missed.
  useEffect(() => { const t = setInterval(() => { setNow(Date.now()); }, 1000); const p = setInterval(load, 5000); return () => { clearInterval(t); clearInterval(p); }; }, [load]);
  // While the host is here, keep the request alive; leaving the lobby cancels it.
  const hosting = Boolean(lobby && lobby !== "gone" && lobby.status === "open" && lobby.from_id === profile?.id);
  useEffect(() => {
    if (!hosting) return;
    fire(sb.rpc("lobby_heartbeat", { request_id: id }));
    const t = setInterval(() => fire(sb.rpc("lobby_heartbeat", { request_id: id })), 10000);
    return () => {
      clearInterval(t);
      // Unmounting while still open means the host went elsewhere in the app.
      // (A closed tab is caught by the server after 45 seconds.)
      fire(sb.rpc("cancel_match_request", { request_id: id }));
    };
  }, [hosting, id, sb]);
  useEffect(() => { if (lobby && lobby !== "gone" && lobby.status === "started" && lobby.match_id) router.replace(`/match/${lobby.match_id}`); }, [lobby, router]);

  if (lobby === null) return <main className="page" />;
  if (lobby === "gone") return <main className="page"><h1>Request not found</h1><p className="muted">It may have been cancelled or expired.</p></main>;

  const mine = lobby.from_id === profile?.id;
  const me = lobby.match_invitees.find((i) => i.user_id === profile?.id);
  const left = new Date(lobby.expires_at).getTime() - now;
  const open = lobby.status === "open" && left > 0;
  const act = async (fn: string, args: Record<string, unknown>) => {
    setErr("");
    const { data, error } = await sb.rpc(fn, args);
    if (error) setErr(errorText(error));
    else if (typeof data === "string" && fn !== "cancel_match_request") router.replace(`/match/${data}`);
    void load();
  };
  const closedText: Record<string, string> = { cancelled: "The request was cancelled.", expired: "The request expired.", declined: lobby.match_invitees.length > 1 ? "Nobody could play this time." : "Your friend can't play right now.", started: "Starting…" };

  return (
    <main className="page fit" style={{ maxWidth: 480 }}>
      <div className="stack" style={{ gap: 4 }}>
        <p className="overline">Lobby</p>
        <h1>{modeName(lobby)}</h1>
        <p className="muted">
          {LEVEL[lobby.difficulty]} · {lobby.mistake_limit} {lobby.mistake_limit === 1 ? "mistake" : "mistakes"} {lobby.mode === "coop" ? "for the team" : "each"}
          {lobby.time_limit_min ? ` · ${lobby.time_limit_min} min limit` : ""}
        </p>
        {open && <p className="muted tabular" style={{ fontSize: 14 }}>Closes in {formatTime(left)}</p>}
      </div>
      <div className="fit-grow"><ul className="list fit-scroll">
        <li>
          <Badge name={lobby.sender.username} colour={lobby.sender.badge_colour} />
          <strong style={{ flex: 1 }}>{lobby.sender.username}{mine ? " (you)" : ""}</strong>
          <span className="chip">Host</span>
        </li>
        {lobby.match_invitees.map((i) => (
          <li key={i.user_id}>
            <Badge name={i.profiles.username} colour={i.profiles.badge_colour} />
            <strong style={{ flex: 1 }}>{i.profiles.username}{i.user_id === profile?.id ? " (you)" : ""}</strong>
            <span className={`chip ${i.response === "joined" ? "chip-online" : ""}`} style={i.response === "declined" ? { opacity: 0.6 } : undefined}>
              {i.response === "waiting" && open && <span className="live-dot" style={{ width: 6, height: 6, marginRight: 6, verticalAlign: 1 }} aria-hidden />}{RESPONSE[i.response]}
            </span>
          </li>
        ))}
      </ul></div>
      {!open && <p role="status">{closedText[lobby.status] ?? "This request has closed."}</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
      {open && mine && (
        <div className="stack">
          <p className="banner-note">Stay on this page. Leaving it cancels the request.</p>
          {lobby.match_invitees.length === 1 && <p className="muted" style={{ fontSize: 14 }}>Starts as soon as {lobby.match_invitees[0].profiles.username} joins.</p>}
          {lobby.match_invitees.length > 1 && lobby.match_invitees.some((i) => i.response === "joined") && (
            <button className="btn btn-primary btn-block" onClick={() => act("start_now", { request_id: lobby.id })}>Start with who joined</button>
          )}
          <button className="btn btn-block" onClick={() => act("cancel_match_request", { request_id: lobby.id })}>Cancel</button>
        </div>
      )}
      {open && me && me.response === "waiting" && (
        <div className="stack">
          <button className="btn btn-primary btn-block" onClick={() => act("respond_match_request", { request_id: lobby.id, join_it: true })}>Join</button>
          <button className="btn btn-text btn-block" onClick={() => act("respond_match_request", { request_id: lobby.id, join_it: false })}>Not now</button>
        </div>
      )}
      {open && me?.response === "joined" && <p className="muted"><span className="live-dot" style={{ marginRight: 8 }} aria-hidden />You're in. Waiting for the others.</p>}
      {!open && <button className="btn btn-block" onClick={() => router.push("/")}>Back to Play</button>}
    </main>
  );
}

export default function Page() {
  return <SignInGate next="/"><LobbyView /></SignInGate>;
}
