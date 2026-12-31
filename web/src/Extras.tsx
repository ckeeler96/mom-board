import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { custom } from "./custom";
import { hearts } from "./hearts";
import { say } from "./toast";

/* Puts what's in custom.tsx on the pages. */

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Glides in once when Home opens, then rests in the sky. */
export const Flyer = () => custom.flyer && <span className="flyer" aria-hidden>{custom.flyer()}</span>;

/** Stands among the flowers. */
export function Centerpiece() {
  const piece = custom.centerpiece;
  if (!piece) return null;
  return (
    <button type="button" className="centerpiece" aria-label={piece.label} title={piece.label} onClick={(e) => { hearts(e.currentTarget); say(piece.words); }}>
      {piece.art()}
    </button>
  );
}

/** When the last thing on a list is checked, hearts rise up the whole screen. */
export function useCelebration(day: string, done: number, total: number) {
  const [up, setUp] = useState(false);
  const before = useRef({ day, done, total });
  useEffect(() => {
    const b = before.current;
    if (b.day === day && b.total === total && done > b.done && done === total && !still()) setUp(true);
    before.current = { day, done, total };
  }, [day, done, total]);
  return up && <Celebration onGone={() => setUp(false)} />;
}

export function Celebration({ onGone }: { onGone: () => void }) {
  return createPortal(
    <div className="celebration" aria-hidden onAnimationEnd={(e) => e.target === e.currentTarget && onGone()}>
      {custom.celebration?.()}
      {Array.from({ length: 9 }, (_, i) => <i key={i} style={{ marginLeft: `${((i * 37) % 44) - 22}px` }} />)}
    </div>,
    document.body,
  );
}
