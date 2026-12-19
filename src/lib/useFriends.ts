"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "./session";
import { supabaseBrowser } from "./supabase/client";

export interface Friend { id: string; username: string; badge_colour: number }
export interface FriendRequest { id: string; created_at: string; other: Friend; incoming: boolean }

export function useFriends() {
  const { profile, version } = useSession();
  const [friends, setFriends] = useState<Friend[]>([]);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    if (!profile) return;
    const sb = supabaseBrowser();
    const [{ data: f }, { data: r }] = await Promise.all([
      sb.rpc("my_friends"),
      sb.from("friend_requests")
        .select("id, created_at, from_id, to_id, from:profiles!friend_requests_from_id_fkey(id, username, badge_colour), to:profiles!friend_requests_to_id_fkey(id, username, badge_colour)")
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
    ]);
    setFriends((f ?? []) as Friend[]);
    setRequests(((r ?? []) as unknown as { id: string; created_at: string; from_id: string; from: Friend; to: Friend }[]).map((x) => ({
      id: x.id, created_at: x.created_at, incoming: x.from_id !== profile.id, other: x.from_id !== profile.id ? x.from : x.to,
    })));
    setLoaded(true);
  }, [profile]);
  useEffect(() => { void reload(); }, [reload, version]);
  return { friends, requests, reload, loaded };
}
