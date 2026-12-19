"use client";
import { supabaseBrowser } from "./supabase/client";

export async function signInWithGoogle(next = "/") {
  const sb = supabaseBrowser();
  await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next)}`, scopes: "openid email profile" },
  });
}

export async function signOut() {
  await supabaseBrowser().auth.signOut();
  location.href = "/";
}
