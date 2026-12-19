"use client";
import { signInWithGoogle } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { supabaseConfigured } from "@/lib/supabase/client";

/** Shows children to signed-in players with a username, otherwise a sign-in prompt. */
export function SignInGate({ next, children }: { next: string; children: React.ReactNode }) {
  const { ready, profile } = useSession();
  if (!ready) return <main className="page" />;
  if (!supabaseConfigured) {
    return <main className="page"><h1>Not connected</h1><p className="muted">Friends and matches need Supabase. Follow the setup steps in the README.</p></main>;
  }
  if (!profile) {
    return (
      <main className="page" style={{ maxWidth: 440 }}>
        <h1>Sign in to play with friends</h1>
        <p className="muted">Solo play works without an account. Friends, requests and matches need one.</p>
        <button className="btn btn-primary btn-block" onClick={() => signInWithGoogle(next)}>Continue with Google</button>
      </main>
    );
  }
  return <>{children}</>;
}
