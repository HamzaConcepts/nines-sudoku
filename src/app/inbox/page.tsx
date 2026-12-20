"use client";
import { InboxContent } from "@/components/InboxContent";
import { SignInGate } from "@/components/SignInGate";

export default function Page() {
  return <SignInGate next="/inbox"><main className="page"><h1>Inbox</h1><InboxContent /></main></SignInGate>;
}
