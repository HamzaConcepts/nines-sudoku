"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useSettings } from "@/game/settings";
import { badgeColour, OnlineStatus, Profile, Toast, useSession } from "@/lib/session";
import { supabaseBrowser, supabaseConfigured } from "@/lib/supabase/client";
import { syncSoloResults } from "@/lib/sync";
import { refreshPush } from "@/lib/push";
import { sfx } from "@/game/sound";
import s from "./Chrome.module.css";
import { BellIcon, FriendsIcon, ProfileIcon, SettingsIcon, SoloIcon } from "./Icons";
import { LEVELS } from "@/game/levels";
import { modeName } from "@/game/modes";
import { usePanel } from "@/lib/panel";
import { Panel } from "./Panel";
import { SettingsContent } from "./SettingsContent";
import { InboxContent } from "./InboxContent";
import { RulesContent } from "./RulesContent";

const LEVEL: Record<string, string> = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v.name]));

export function AppChrome({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const theme = useSettings((x) => x.theme);
  const session = useSession();
  const [pending, setPending] = useState(0);
  const onlineChannel = useRef<RealtimeChannel | null>(null);
  const subscribed = useRef(false);
  const tracked = useRef("");
  /** Presence messages are rate limited, so only send one when the status really changes. */
  const trackStatus = async () => {
    const status = location.pathname.startsWith("/match/") ? "in_game" : "online";
    if (!onlineChannel.current || !subscribed.current || tracked.current === status) return;
    tracked.current = status;
    await onlineChannel.current.track({ status });
  };
  const inGame = path.startsWith("/match/") || path.startsWith("/play");
  const panel = usePanel();
  // A new screen closes any open panel.
  useEffect(() => { usePanel.getState().close(); }, [path]);

  // Theme and palette
  const palette = useSettings((x) => x.palette);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    if (palette === "classic") root.dataset.palette = "classic";
    else delete root.dataset.palette;
  }, [theme, palette]);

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
      if (profile) { void syncSoloResults(); void refreshPush(); }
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

  // Personal channel: friend and match requests. Every notice is a toast with a ding,
  // plus a system notification when the tab is in the background.
  const uid = session.profile?.id;
  useEffect(() => {
    if (!uid) return;
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let cancelled = false;

    const seen = new Set<string>(JSON.parse(sessionStorage.getItem("nines-seen") ?? "[]"));
    const notify = (t: Toast) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      sessionStorage.setItem("nines-seen", JSON.stringify([...seen].slice(-200)));
      // Home and the inbox already list match invites, so a toast there would say it twice.
      const listed = Boolean(t.requestId) && (location.pathname === "/" || location.pathname === "/inbox");
      if (!listed) useSession.getState().toast(t);
      sfx.request();
      if (document.hidden && "Notification" in window && Notification.permission === "granted") {
        try { new Notification("Nines", { body: t.text, icon: "/icon-192.png", tag: t.id }); } catch {}
      }
    };

    const matchToast = async (rid: string) => {
      const { data } = await sb.from("match_requests").select("id, mode, interactive, chaos, difficulty, status, expires_at, profiles!match_requests_from_id_fkey(username)").eq("id", rid).maybeSingle();
      if (!data || data.status !== "open" || new Date(data.expires_at) < new Date()) return;
      const from = (data as unknown as { profiles?: { username: string } }).profiles?.username ?? "A friend";
      notify({ id: `mr-${rid}`, text: `${from} wants to play ${modeName(data)}, ${LEVEL[data.difficulty] ?? ""}`, action: { label: "Join", href: `/lobby/${rid}` }, requestId: rid });
    };

    const friendToast = async (requestId: string) => {
      const { data } = await sb.from("friend_requests").select("id, status, profiles!friend_requests_from_id_fkey(username)").eq("id", requestId).maybeSingle();
      if (!data || data.status !== "pending") return;
      const from = (data as unknown as { profiles?: { username: string } }).profiles?.username ?? "Someone";
      notify({ id: `fr-${requestId}`, text: `${from} sent you a friend request.`, action: { label: "View", href: "/friends" } });
    };

    // Tell the host when invitees answer, unless they're already watching the lobby.
    const lobbyToast = async (rid: string) => {
      if (location.pathname === `/lobby/${rid}`) return;
      const { data } = await sb.from("match_requests").select("from_id, status, match_invitees(user_id, response, profiles(username))").eq("id", rid).maybeSingle();
      if (!data || data.from_id !== uid) return;
      for (const i of (data as unknown as { match_invitees: { user_id: string; response: string; profiles: { username: string } }[] }).match_invitees) {
        if (i.response === "joined") notify({ id: `lj-${rid}-${i.user_id}`, text: `${i.profiles.username} joined your game.`, action: { label: "Lobby", href: `/lobby/${rid}` } });
        if (i.response === "declined") notify({ id: `ld-${rid}-${i.user_id}`, text: `${i.profiles.username} can't play right now.` });
      }
    };

    // Catch anything a live message missed (or that arrived while signed out).
    const sweep = async () => {
      const [{ data: fr }, { data: inv }] = await Promise.all([
        sb.from("friend_requests").select("id").eq("to_id", uid).eq("status", "pending"),
        sb.from("match_invitees").select("request_id, match_requests!inner(status, expires_at)").eq("user_id", uid).eq("response", "waiting").eq("match_requests.status", "open"),
      ]);
      for (const r of fr ?? []) if (!seen.has(`fr-${r.id}`)) await friendToast(r.id);
      for (const r of inv ?? []) if (!seen.has(`mr-${r.request_id}`)) await matchToast(r.request_id);
    };

    (async () => {
      await sb.realtime.setAuth();
      if (cancelled) return;
      ch = sb.channel(`user:${uid}`, { config: { private: true } });
      ch.on("broadcast", { event: "*" }, async (msg) => {
        const st = useSession.getState();
        const p = msg.payload as Record<string, string>;
        st.bump();
        if (msg.event === "friend_request") await friendToast(p.id);
        else if (msg.event === "friend_accepted") notify({ id: `fa-${p.id}`, text: "Your friend request was accepted.", action: { label: "Friends", href: "/friends" } });
        else if (msg.event === "match_request") await matchToast(p.request_id);
        else if (msg.event === "lobby") { st.bumpLobby(p.request_id); await lobbyToast(p.request_id); }
        else if (msg.event === "match_started") {
          if (location.pathname.startsWith(`/match/${p.match_id}`)) return;
          if (location.pathname.startsWith("/lobby/")) router.push(`/match/${p.match_id}`);
          // Elsewhere (Home lists it as "In progress"), offer a way back in.
          else if (location.pathname !== "/") notify({ id: `ms-${p.match_id}`, text: "Your game has started.", action: { label: "Rejoin", href: `/match/${p.match_id}` } });
        }
      });
      ch.subscribe((status) => { if (status === "SUBSCRIBED") void sweep(); });
    })();
    const t = setInterval(() => { if (!document.hidden) void sweep(); }, 20000);
    const onVisible = () => { if (!document.hidden) void sweep(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      if (ch) void sb.removeChannel(ch);
    };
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
        if (status === "SUBSCRIBED") {
          subscribed.current = true;
          tracked.current = "";
          await trackStatus();
        } else subscribed.current = false;
      });
      onlineChannel.current = ch;
    })();
    return () => { cancelled = true; onlineChannel.current = null; if (ch) void sb.removeChannel(ch); };
  }, [uid]);

  useEffect(() => { void trackStatus(); }, [path]);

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

  const tabs = session.profile ? [
    { href: "/", label: "Play", icon: <SoloIcon /> },
    { href: "/friends", label: "Friends", icon: <FriendsIcon /> },
    { href: "/profile", label: "Profile", icon: <ProfileIcon /> },
  ] : [];
  // Pages reached from Play (invite, lobby, rules) keep the Play tab lit.
  const current = (href: string) => (href === "/" ? path === "/" || /^\/(invite|lobby|rules|inbox)/.test(path) : path.startsWith(href));
  const hideChrome = inGame || path.startsWith("/welcome");

  return (
    <>
      {!hideChrome && (
        <header className={s.top}>
          <div className={s.topInner}>
            <Link href="/" className={s.logo}><img className={s.mark} src="/icon-192.png" alt="" width={28} height={28} />Nines</Link>
            <nav className={s.links} aria-label="Main">
              {tabs.filter((t) => t.href !== "/profile").map((t) => <Link key={t.href} href={t.href} aria-current={current(t.href) ? "page" : undefined}>{t.label}</Link>)}
            </nav>
            <div className={s.icons}>
              {session.profile && (
                <button type="button" className={s.icon} onClick={() => panel.show("inbox")} aria-label={`Inbox${pending ? `, ${pending} waiting` : ""}`}>
                  <BellIcon />{pending > 0 && <span className={s.dot}>{pending}</span>}
                </button>
              )}
              <button type="button" className={s.icon} onClick={() => panel.show("settings")} aria-label="Settings"><SettingsIcon /></button>
              {session.profile && (
                <Link href="/profile" className={s.icon} aria-label="Profile">
                  <span className="badge" style={{ background: badgeColour(session.profile.badge_colour), width: 30, height: 30, fontSize: 13 }}>{session.profile.username[0]}</span>
                </Link>
              )}
            </div>
          </div>
        </header>
      )}
      <div className={`app-main ${hideChrome ? "app-main-full" : ""} ${!hideChrome && !tabs.length ? "app-main-notabs" : ""}`}>{children}</div>
      {panel.open === "settings" && <Panel title="Settings" onClose={panel.close}><SettingsContent /></Panel>}
      {panel.open === "inbox" && <Panel title="Inbox" onClose={panel.close}><InboxContent /></Panel>}
      {panel.open === "rules" && <Panel title="How to play" onClose={panel.close}><RulesContent /></Panel>}
      {!hideChrome && tabs.length > 0 && (
        <nav className={s.tabs} aria-label="Main">
          {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={current(t.href) ? "page" : undefined}>{t.icon}<span>{t.label}</span></Link>)}
        </nav>
      )}
      <div className={`${s.toasts} ${hideChrome ? s.toastsTop : ""}`} aria-live="polite">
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
