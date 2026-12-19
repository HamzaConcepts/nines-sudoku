import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

/** Google sends the player back here; swap the code for a session cookie. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next") ?? "/";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";
  if (code) {
    const sb = await supabaseServer();
    const { data, error } = await sb.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      const { data: profile } = await sb.from("profiles").select("id").eq("id", data.user.id).maybeSingle();
      return NextResponse.redirect(new URL(profile ? next : `/welcome/username?next=${encodeURIComponent(next)}`, url.origin));
    }
  }
  return NextResponse.redirect(new URL("/?signin=failed", url.origin));
}
