import { SignInGate } from "@/components/SignInGate";
import MatchGame from "./MatchGame";

export const metadata = { title: "Match · Nines" };

export default function Page() {
  return <SignInGate next="/"><MatchGame /></SignInGate>;
}
