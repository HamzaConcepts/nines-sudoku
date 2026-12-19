"use client";
import { clearUnsynced, loadUnsynced } from "@/game/solo";
import { supabaseBrowser, supabaseConfigured } from "./supabase/client";

/** Upload solo results played while signed out (or offline) once a session exists. */
export async function syncSoloResults() {
  if (!supabaseConfigured) return;
  const pending = loadUnsynced();
  if (!pending.length) return;
  const sb = supabaseBrowser();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  const { data: profile } = await sb.from("profiles").select("id").eq("id", session.user.id).maybeSingle();
  if (!profile) return; // Username not chosen yet; try again later.
  const { error } = await sb.rpc("record_solo_results", { results: pending });
  if (!error) clearUnsynced(pending.map((r) => r.id));
}
