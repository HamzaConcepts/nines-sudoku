import Link from "next/link";
import type { Metadata } from "next";
import { RulesContent } from "@/components/RulesContent";

export const metadata: Metadata = { title: "How to play · Nines" };

export default function RulesPage() {
  return (
    <main className="page rules" style={{ maxWidth: 640 }}>
      <div className="stack" style={{ gap: 4 }}>
        <p className="overline">How to play</p>
        <h1>The rules</h1>
      </div>
      <RulesContent />
      <p><Link className="btn" href="/">Back to Play</Link></p>
    </main>
  );
}
