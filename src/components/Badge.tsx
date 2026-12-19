import { badgeColour } from "@/lib/session";
export function Badge({ name, colour, size = 32 }: { name: string; colour?: number; size?: number }) {
  return (
    <span className="badge" style={{ background: badgeColour(colour), width: size, height: size, fontSize: size * 0.44 }} aria-hidden>
      {name.slice(0, 1)}
    </span>
  );
}
