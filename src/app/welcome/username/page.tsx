"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { UsernameForm } from "@/components/UsernameForm";
import { useSession } from "@/lib/session";
import { syncSoloResults } from "@/lib/sync";

function ChooseUsername() {
  const router = useRouter();
  const params = useSearchParams();
  const { ready, user, profile, set } = useSession();
  useEffect(() => { if (ready && !user) router.replace("/"); if (ready && profile) router.replace(params.get("next") ?? "/"); }, [ready, user, profile, router, params]);
  return (
    <main className="page" style={{ maxWidth: 440 }}>
      <div className="stack" style={{ gap: 8, marginTop: 24 }}>
        <span className="logo-mark" aria-hidden>{Array.from({ length: 9 }, (_, i) => <span key={i} />)}</span>
        <p className="overline">Welcome to Nines</p>
        <h1>Choose your username</h1>
        <p className="muted">This is the only thing other players see, with your badge. Your Google name and email stay private.</p>
      </div>
      <UsernameForm submitLabel="Continue" onDone={(p) => { set({ profile: p }); void syncSoloResults(); router.replace(params.get("next") ?? "/"); }} />
    </main>
  );
}

export default function Page() {
  return <Suspense><ChooseUsername /></Suspense>;
}
