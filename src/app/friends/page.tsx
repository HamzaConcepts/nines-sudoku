"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/Badge";
import { errorText } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useFriends } from "@/lib/useFriends";
import { SignInGate } from "@/components/SignInGate";

interface Found { id: string; username: string; badge_colour: number; relation: "self" | "friend" | "requested" | "incoming" | "none" }

export default function FriendsPage() {
  return <SignInGate next="/friends"><Friends /></SignInGate>;
}

function Friends() {
  const { online } = useSession();
  const { friends, requests, reload, loaded } = useFriends();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null | "none">(null);
  const [msg, setMsg] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const sb = supabaseBrowser();

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    const { data, error } = await sb.rpc("find_player", { name: query });
    if (error) { setMsg(errorText(error)); return; }
    setFound((data as Found[])[0] ?? "none");
  };
  const add = async (name: string) => {
    const { error } = await sb.rpc("send_friend_request", { name });
    if (error) { setMsg(errorText(error)); return; }
    setFound((f) => (f && f !== "none" ? { ...f, relation: f.relation === "incoming" ? "friend" : "requested" } : f));
    void reload();
  };
  const respond = async (id: string, accept: boolean) => {
    const { error } = await sb.rpc("respond_friend_request", { request_id: id, accept });
    if (error) setMsg(errorText(error));
    void reload();
  };
  const remove = async (id: string, block: boolean) => {
    setMenu(null);
    const { error } = await sb.rpc(block ? "block_user" : "remove_friend", block ? { target: id } : { friend: id });
    if (error) setMsg(errorText(error));
    void reload();
  };

  const incoming = requests.filter((r) => r.incoming);
  const outgoing = requests.filter((r) => !r.incoming);
  const sorted = [...friends].sort((a, b) => Number(Boolean(online[b.id])) - Number(Boolean(online[a.id])) || a.username.localeCompare(b.username));

  return (
    <main className="page">
      <h1>Friends</h1>
      <form className="stack" onSubmit={search}>
        <label className="label" htmlFor="add">Add a friend</label>
        <div className="row">
          <input id="add" className="input" placeholder="Exact username" value={query} onChange={(e) => { setQuery(e.target.value); setFound(null); }} autoCapitalize="none" autoComplete="off" spellCheck={false} />
          <button className="btn" disabled={query.trim().length < 3}>Find</button>
        </div>
        {found === "none" && <p className="muted" style={{ fontSize: 14 }}>No player has that username.</p>}
        {found && found !== "none" && (
          <ul className="list">
            <li>
              <Badge name={found.username} colour={found.badge_colour} />
              <strong style={{ flex: 1 }}>{found.username}</strong>
              {found.relation === "none" && <button type="button" className="btn btn-primary" onClick={() => add(found.username)}>Add</button>}
              {found.relation === "incoming" && <button type="button" className="btn btn-primary" onClick={() => add(found.username)}>Accept</button>}
              {found.relation === "requested" && <button type="button" className="btn" disabled>Requested</button>}
              {found.relation === "friend" && <span className="muted">Friends</span>}
              {found.relation === "self" && <span className="muted">You</span>}
            </li>
          </ul>
        )}
        {msg && <p className="error-text" role="alert">{msg}</p>}
      </form>

      {incoming.length > 0 && (
        <section className="stack">
          <p className="overline">Friend requests</p>
          <ul className="list">
            {incoming.map((r) => (
              <li key={r.id}>
                <Badge name={r.other.username} colour={r.other.badge_colour} />
                <strong style={{ flex: 1 }}>{r.other.username}</strong>
                <button className="btn btn-text" onClick={() => respond(r.id, false)}>Decline</button>
                <button className="btn btn-primary" onClick={() => respond(r.id, true)}>Accept</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="stack">
        <p className="overline">Your friends</p>
        {loaded && !friends.length && <p className="muted">No friends yet. Ask a friend for their username and add them above.</p>}
        <ul className="list">
          {sorted.map((f) => (
            <li key={f.id} style={{ position: "relative" }}>
              <Badge name={f.username} colour={f.badge_colour} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{f.username}</strong>{" "}
                {online[f.id] === "online" && <span className="chip chip-online">Online</span>}
                {online[f.id] === "in_game" && <span className="chip">In a game</span>}
              </div>
              <button className="btn btn-text" aria-haspopup="menu" aria-expanded={menu === f.id} onClick={() => setMenu(menu === f.id ? null : f.id)} aria-label={`More for ${f.username}`}>•••</button>
              <Link className="btn btn-primary" href={`/invite?friend=${f.id}`}>Play</Link>
              {menu === f.id && (
                <div role="menu" className="card" style={{ position: "absolute", right: 0, top: "100%", zIndex: 5, boxShadow: "var(--shadow-sheet)", padding: 8 }}>
                  <button role="menuitem" className="btn btn-text" onClick={() => remove(f.id, false)}>Remove friend</button>
                  <button role="menuitem" className="btn btn-text" style={{ color: "var(--error)" }} onClick={() => remove(f.id, true)}>Block</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {outgoing.length > 0 && (
        <section className="stack">
          <p className="overline">Sent</p>
          <ul className="list">
            {outgoing.map((r) => (
              <li key={r.id}>
                <Badge name={r.other.username} colour={r.other.badge_colour} />
                <strong style={{ flex: 1 }}>{r.other.username}</strong>
                <span className="chip">Request sent</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
