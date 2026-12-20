"use client";
import { Badge } from "@/components/Badge";
import { MatchRequestRow, useIncomingMatches } from "@/components/Requests";
import { SignInGate } from "@/components/SignInGate";
import { useFriends } from "@/lib/useFriends";
import { supabaseBrowser } from "@/lib/supabase/client";

function Inbox() {
  const matches = useIncomingMatches(true);
  const { requests, reload } = useFriends();
  const respond = async (id: string, accept: boolean) => { await supabaseBrowser().rpc("respond_friend_request", { request_id: id, accept }); void reload(); };
  const incoming = requests.filter((r) => r.incoming);
  return (
    <main className="page">
      <h1>Inbox</h1>
      <section className="stack">
        <p className="overline">Match requests</p>
        {!matches.length && <p className="muted">No match requests in the last 24 hours.</p>}
        <ul className="list">{matches.map((r) => <MatchRequestRow key={r.id} r={r} />)}</ul>
      </section>
      <section className="stack">
        <p className="overline">Friend requests</p>
        {!incoming.length && <p className="muted">None waiting.</p>}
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
    </main>
  );
}

export default function Page() {
  return <SignInGate next="/inbox"><Inbox /></SignInGate>;
}
