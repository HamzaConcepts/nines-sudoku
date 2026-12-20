import type { Card } from "@/game/chaos";

/** Two-tone line icons drawn for Chaos, on a 24 px grid. */
const PATHS: Record<Card, string> = {
  ink: '<path d="M12 3.5c3.2 4.4 6 7.6 6 10.8a6 6 0 0 1-12 0c0-3.2 2.8-6.4 6-10.8z"/><path d="M9.5 15.5a2.6 2.6 0 0 0 2.5 2"/><circle cx="4" cy="20" r=".9" fill="currentColor"/><circle cx="20.5" cy="18.5" r=".9" fill="currentColor"/>',
  frost: '<path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.6 4.6 12 7l2.4-2.4M9.6 19.4 12 17l2.4 2.4M4.6 10.6l3.3-.9-.9-3.3M19.4 13.4l-3.3.9.9 3.3M4.6 13.4l3.3.9-.9 3.3M19.4 10.6l-3.3-.9.9-3.3"/>',
  fog: '<path d="M3 8c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0M3 13c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0M5 18c2-1.6 4-1.6 6 0s4 1.6 6 0"/>',
  lantern: '<path d="M9.5 3h5M12 3v2.5M8 7.5h8l-1 10H9z"/><path d="M7 17.5h10M10 21h4M12 17.5V21"/><path d="M12 10c1.2 1.4 1.5 2.6 0 4.2-1.5-1.6-1.2-2.8 0-4.2z" fill="currentColor"/>',
  spyglass: '<path d="M3.5 15.5 15 9.5l2 4-11.5 6z"/><path d="m15 9.5 4.2-2.2 2 4-4.2 2.2M10.5 17.5 9 22M10.5 17.5l3 4.5"/><circle cx="5" cy="5" r="1.4"/>',
  mirror: '<path d="M12 2.5 20.2 7.2v9.6L12 21.5l-8.2-4.7V7.2z"/><path d="M9.5 7.5 7 12.5M13 7l-5 9.5"/>',
};

export const iconSvg = (k: Card, size = 24) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[k]}</svg>`;

export function CardIcon({ card, size = 24 }: { card: Card; size?: number }) {
  // Static markup from the table above, never user data.
  return <span style={{ display: "inline-flex", lineHeight: 0 }} aria-hidden dangerouslySetInnerHTML={{ __html: iconSvg(card, size) }} />;
}
