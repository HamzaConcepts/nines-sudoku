import { Suspense } from "react";
import SoloGame from "./SoloGame";

export const metadata = { title: "Solo · Nines" };

export default function PlayPage() {
  return (
    <Suspense>
      <SoloGame />
    </Suspense>
  );
}
