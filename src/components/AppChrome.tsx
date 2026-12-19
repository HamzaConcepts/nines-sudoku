"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useSettings } from "@/game/settings";
import { badgeColour, OnlineStatus, Profile, useSession } from "@/lib/session";
import { supabaseBrowser, supabaseConfigured } from "@/lib/supabase/client";
import { syncSoloResults } from "@/lib/sync";
import s from "./Chrome.module.css";
import { BellIcon, SettingsIcon } from "./Icons";

const MODE = { versus: "Versus", coop: "Co-op" } as Record<string, string>;
const LEVEL = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" } as Record<string, string>;

export function AppChrome({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const theme = useSettings((x) => x.theme);
  const session = useSession();
  const [pending, setPending] = useState(0);
  const onlineChannel = useRef<RealtimeChannel | null>(null);
  const inGame = path.startsWith("/match/") || path.startsWith("/play");

  // Theme
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);

  // Offline support
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  // Session and profile
  useEffect(() => {
    if (!supabaseConfigured) { session.set({ ready: true }); return; }
    const sb = supabaseBrowser();
    const load = async () => {
      const { data: { user } } = await sb.auth.getUser();
      let profile: Profile | null = null;
      if (user) {
        const { data } = await sb.from("profiles").select("id, username, badge_colour").eq("id", user.id).maybeSingle();
        profile = data as Profile | null;
      }
      useSession.getState().set({ ready: true, user, profile });
      if (profile) void syncSoloResults();
    };
    void load();
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void load();
    });
    return () => sub.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New users choose a username before anything else.
  useEffect(() => {
    if (session.ready && session.user && !session.profile && !path.startsWith("/welcome/username") && !path.startsWith("/play")) {
      router.replace("/welcome/username");
    }
  }, [session.ready, session.user, session.profile, path, router]);

  // Personal channel: friend and match requests.
  const uid = session.profile?.id;
  useEffect(() => {
    if (!uid) return;
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      await sb.realtime.setAuth();
      if (cancelled) return;
      ch = sb.channel(`user:${uid}`, { config: { private: true } });
      ch.on("broadcast", { event: "*" }, async (msg) => {
        const st = useSession.getState();
        const p = msg.payload as Record<string, string>;
        st.bump();
        if (msg.event === "friend_request") {
          st.toast({ id: `fr-${p.id}`, text: "You have a new friend request.", action: { label: "View", href: "/friends" } });
        } else if (msg.event === "friend_accepted") {
          st.toast({ id: `fa-${p.id}`, text: "Your friend request was accepted.", action: { label: "Friends", href: "/friends" } });
        } else if (msg.event === "match_request") {
          const { data } = await sb.from("match_requests").select("id, mode, difficulty, from_id, profiles!match_requests_from_id_fkey(username)").eq("id", p.request_id).maybeSingle();
          const from = (data as unknown as { profiles?: { username: string } })?.profiles?.username ?? "A friend";
          const text = `${from} wants to play ${MODE[data?.mode] ?? ""}, ${LEVEL[data?.difficulty] ?? ""}`;
          st.toast({ id: `mr-${p.request_id}`, text, action: { label: "Join", href: `/lobby/${p.request_id}` }, requestId: p.request_id });
          if (useSettings.getState().sound) beep(660);
          if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification("Nines", { body: text, icon: "/icon.svg" });
        } else if (msg.event === "lobby") {
          st.bumpLobby(p.request_id);
        } else if (msg.event === "match_started") {
          if (useSettings.getState().sound) beep(880);
          if (!location.pathname.startsWith(`/match/${p.match_id}`) && location.pathname.startsWith("/lobby/")) router.push(`/match/${p.match_id}`);
        }
      });
      ch.subscribe();
    })();
    return () => { cancelled = true; if (ch) void sb.removeChannel(ch); };
  }, [uid, router]);

  // Presence: who is online or in a game.
  useEffect(() => {
    if (!uid) return;
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      await sb.realtime.setAuth();
      if (cancelled) return;
      ch = sb.channel("online", { config: { private: true, presence: { key: uid } } });
      ch.on("presence", { event: "sync" }, () => {
        const state = ch!.presenceState<{ status: OnlineStatus }>();
        const online: Record<string, OnlineStatus> = {};
        for (const [k, metas] of Object.entries(state)) online[k] = metas.some((m) => m.status === "in_game") ? "in_game" : "online";
        useSession.getState().set({ online });
      });
      ch.subscribe(async (status) => {
        if (status === "SUBSCRIBED") await ch!.track({ status: location.pathname.startsWith("/match/") ? "in_game" : "online" });
      });
      onlineChannel.current = ch;
    })();
    return () => { cancelled = true; onlineChannel.current = null; if (ch) void sb.removeChannel(ch); };
  }, [uid]);

  useEffect(() => {
    void onlineChannel.current?.track({ status: path.startsWith("/match/") ? "in_game" : "online" });
  }, [path]);

  // Inbox count: pending friend requests and open match invites.
  useEffect(() => {
    if (!uid) { setPending(0); return; }
    const sb = supabaseBrowser();
    (async () => {
      const [{ count: fr }, { data: inv }] = await Promise.all([
        sb.from("friend_requests").select("id", { count: "exact", head: true }).eq("to_id", uid).eq("status", "pending"),
        sb.from("match_invitees").select("response, match_requests!inner(status, expires_at)").eq("user_id", uid).eq("response", "waiting").eq("match_requests.status", "open"),
      ]);
      const live = (inv ?? []).filter((r) => new Date((r as unknown as { match_requests: { expires_at: string } }).match_requests.expires_at) > new Date());
      setPending((fr ?? 0) + live.length);
    })();
  }, [uid, session.version, path]);

  const tabs = [
    { href: "/", label: "Play" },
    { href: "/friends", label: "Friends" },
    { href: "/profile", label: "Profile" },
  ];
  const current = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const hideChrome = inGame || path.startsWith("/welcome");

  return (
    <>
      {!hideChrome && (
        <header className={s.top}>
          <div className={s.topInner}>
            <Link href="/" className={s.logo}>Nines</Link>
            <nav className={s.links} aria-label="Main">
              {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={current(t.href) ? "page" : undefined}>{t.label}</Link>)}
            </nav>
            <div className={s.icons}>
              {session.profile && (
                <Link href="/inbox" className={s.icon} aria-label={`Inbox${pending ? `, ${pending} waiting` : ""}`}>
                  <BellIcon />{pending > 0 && <span className={s.dot}>{pending}</span>}
                </Link>
              )}
              <Link href="/settings" className={s.icon} aria-label="Settings"><SettingsIcon /></Link>
              {session.profile && (
                <Link href="/profile" className={s.icon} aria-label="Profile">
                  <span className="badge" style={{ background: badgeColour(session.profile.badge_colour), width: 28, height: 28, fontSize: 12 }}>{session.profile.username[0]}</span>
                </Link>
              )}
            </div>
          </div>
        </header>
      )}
      {children}
      {!hideChrome && (
        <nav className={s.tabs} aria-label="Main">
          {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={current(t.href) ? "page" : undefined}>{t.label}</Link>)}
        </nav>
      )}
      <div className={s.toasts} aria-live="polite">
        {session.toasts.map((t) => (
          <div key={t.id} className={s.toast} role="status">
            <span style={{ flex: 1 }}>{t.text}</span>
            {t.action && (
              <Link className={`btn ${s.primary}`} href={t.action.href} onClick={() => session.dismiss(t.id)}>{t.action.label}</Link>
            )}
            <button className="btn btn-text" style={{ color: "inherit" }} onClick={() => session.dismiss(t.id)}>{t.requestId ? "Not now" : "Close"}</button>
          </div>
        ))}
      </div>
    </>
  );
}

function beep(freq: number) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.25);
  } catch {}
}
