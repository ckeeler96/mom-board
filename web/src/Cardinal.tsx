import type { BuddyArt } from "./custom";

/* The cardinals, all drawn here: him, his mate, the chicks and their house. */

/** Facing forward. Drawn so the outfits and holiday hats fit: head at 50, 36. */
function Him({ closed, legs = true }: { closed?: boolean; legs?: boolean }) {
  return (
    <>
      {legs && <path className="c-legs" d="M43 98v9m-5 1 5-3 5 3M57 98v9m-5 1 5-3 5 3" />}
      {legs && <g className="buddy-tail"><path className="c-wing" d="M58 88 88 108q5 3 1 5l-9 1L52 98Z" /></g>}
      <path className="c-red" d="M50 0C54 6 60 10 66 15c9 7 12 17 12 27 8 12 9 27 4 39-5 13-17 20-32 20s-27-7-32-20c-5-12-4-27 4-39 0-10 3-20 12-27C42 11 48 7 50 0Z" />
      <path className="c-breast" d="M50 56c13 0 20 8 20 21 0 13-8 21-20 21s-20-8-20-21c0-13 7-21 20-21Z" />
      <path className="c-line" d="M45 6q3 5 2 11M55 8q-1 5 1 9M42 78q3 3 6 0M52 78q3 3 6 0M47 87q3 3 6 0" />
      <g className="c-left"><path className="c-wing" d="M21 48C9 60 8 82 25 95c7-12 6-34-4-47Z" /><path className="c-line" d="M15 74q6 2 11 0M17 83q5 2 9 1" /></g>
      <g className="c-right"><path className="c-wing" d="M79 48c12 12 13 34-4 47-7-12-6-34 4-47Z" /><path className="c-line" d="M85 74q-6 2-11 0M83 83q-5 2-9 1" /></g>
      <path className="c-mask" d="M50 36c8-3 15 1 15 8 0 8-6 16-15 16s-15-8-15-16c0-7 7-11 15-8Z" />
      {closed
        ? <path className="c-lids" d="M30 32q6 6 12 0M58 32q6 6 12 0" />
        : (
          <g className="buddy-eyes">
            <circle className="c-eye" cx="36" cy="31" r="5" /><circle className="c-eye" cx="64" cy="31" r="5" />
            <circle className="c-glint" cx="37.8" cy="29.2" r="1.8" /><circle className="c-glint" cx="65.8" cy="29.2" r="1.8" />
          </g>
        )}
      <path className="c-beak" d="M40 43q10-8 20 0-2 10-10 13-8-3-10-13Z" /><path className="c-gape" d="M41 44q4.5 4.5 9 4.5t9-4.5" />
    </>
  );
}

const Twigs = () => (
  <>
    <path className="n-bowl" d="M4 0Q50 15 96 0 94 34 50 35 6 34 4 0Z" />
    <path className="n-twig" d="M2 1Q50 20 98 0M8 12Q46 31 92 10M16 23Q54 36 86 20M12 5 30 24M34 9 52 31M60 9 44 30M88 4 68 27M-3 5 14 9M86 9l18-7" />
  </>
);

/** Sits by day, sleeps in the nest at night, and looks over cards. */
export const cardinal: BuddyArt = ({ pose, happy, outfit, wearing: ready }) => {
  // His eyes sit a little higher and wider than the ready-made glasses do.
  const wearing = outfit === "glasses" || outfit === "shades" || outfit === "spa" ? <g transform="translate(-13.5 -10.4) scale(1.27 1.15)">{ready}</g> : ready;
  return pose === "asleep" ? (
    <svg viewBox="0 0 136 98">
      <g transform="translate(23 1) scale(.9)"><g className="buddy-breath"><Him closed legs={false} /></g>{wearing}</g>
      <g transform="translate(18 62)"><Twigs /></g>
      <text className="c-zzz" x="108" y="26">z</text><text className="c-zzz" x="118" y="14">z</text>
    </svg>
  ) : pose === "peeking" ? (
    <svg className="c-peek" viewBox="14 0 72 62"><Him closed={happy} legs={false} />{wearing}</svg>
  ) : (
    <svg viewBox="0 0 112 114"><Him closed={happy} />{wearing}</svg>
  );
};

/** From the side, on the wing, facing right. */
function Flying({ mate, sprig }: { mate?: boolean; sprig?: boolean }) {
  return (
    <g className={mate ? "c-mate" : undefined}>
      <path className="c-wing c-far" d="M82 40C80 22 66 6 46 0c2 18 8 32 22 44Z" />
      <path className="c-wing" d="M42 46 6 58q-6 3-1 6l38-3Z" /><path className="c-line" d="M12 60l28-7" />
      <path className="c-red" d="M32 52C44 38 66 32 90 33 96 24 104 18 116 14c-1 6 0 9 3 13 7 3 11 8 11 15 0 7-5 12-13 14C104 68 82 74 62 70 48 67 38 61 32 52Z" />
      <path className="c-breast" d="M58 64c18 5 40 1 56-10-10 14-32 21-50 17-4-1-6-4-6-7Z" />
      <g className="c-flap"><path className="c-wing" d="M94 42C98 20 90-2 70-14 60 6 56 26 64 46c8 6 22 4 30-4Z" /><path className="c-line" d="M72-4c6 14 9 28 8 44M66 10c4 10 6 20 6 32" /></g>
      <path className="c-mask" d="M121 32c8 0 12 5 11 11-1 6-6 9-12 9-4-5-5-14 1-20Z" />
      <path className="c-beak" d="M127 35q11 1 15 9-8 6-17 4Z" />
      <circle className="c-eye" cx="118" cy="35" r="3.4" /><circle className="c-glint" cx="119" cy="34" r="1.1" />
      {sprig && <g className="c-sprig"><path d="M138 45q12 6 16 18" /><ellipse cx="150" cy="50" rx="6" ry="3.2" transform="rotate(20 150 50)" /><ellipse cx="146" cy="57" rx="6" ry="3.2" transform="rotate(75 146 57)" /><circle cx="155" cy="65" r="3.2" /></g>}
    </g>
  );
}

/** His mate, bringing a sprig of berries home. */
export const Mate = () => <svg viewBox="-2 -18 164 94"><Flying mate sprig /></svg>;

/** Both of them, straight up. */
export const Pair = () => (
  <svg viewBox="0 0 80 300">
    <g transform="translate(-14 150) rotate(-72) scale(.95)"><Flying /></g>
    <g transform="translate(26 270) rotate(-80) scale(.8)"><Flying mate /></g>
  </svg>
);

export const Birdhouse = () => (
  <svg viewBox="0 0 48 140">
    <path className="h-post" d="M20.5 66h7v74h-7Z" /><path className="h-wall" d="M7 30h34v38H7Z" /><path className="h-boards" d="M7 42h34M7 55h34" />
    <circle className="h-door" cx="24" cy="45" r="8" />
    <g className="h-chick"><circle className="c-chick" cx="24" cy="47" r="6" /><circle className="c-eye" cx="22" cy="45.5" r="1" /><circle className="c-eye" cx="26" cy="45.5" r="1" /><path className="c-beak" d="M22 47.5h4l-2 3Z" /></g>
    <path className="h-post" d="M22 56h4v7h-4Z" />
    <path className="h-roof" d="M0 34 24 8l24 26-4 4L24 17 4 38Z" />
    <path className="h-snow" d="M0 34 24 8l24 26q-4 2-6-2-4 1-6-4-4 1-6-5-3 1-6-3-3 4-6 3-2 6-6 5-2 5-6 4-2 4-6 2Z" />
  </svg>
);

const SPOTS = [28, 43, 58, 73];
/** An egg for every quarter of the day's list. They hatch when it's all done. */
export function NestArt({ eggs, hatched }: { eggs: number; hatched: boolean }) {
  return (
    <svg viewBox="-6 -34 112 72">
      {hatched
        ? [28, 50, 72].map((x, i) => (
          <g key={x} className="chick" style={{ animationDelay: `${i * 0.18}s` }}>
            <path className="c-chick" d={`M${x - 11} 8c0-14 3-24 11-26 8 2 11 12 11 26Z`} /><path className="c-line" d={`M${x - 2}-18l-1-6M${x + 1}-18l2-5`} />
            <circle className="c-eye" cx={x - 4} cy="-7" r="1.7" /><circle className="c-eye" cx={x + 4} cy="-7" r="1.7" /><path className="c-beak" d={`M${x - 4}-3h8l-4 7Z`} />
          </g>
        ))
        : SPOTS.slice(0, eggs).map((x) => (
          <g key={x} className="egg" transform={`translate(${x} 0)`}>
            <path className="n-egg" d="M0-17c6 0 9 8 9 14S5 9 0 9-9 3-9-3s3-14 9-14Z" />
            <path className="n-speck" d="M-3-9h.01M3-11h.01M4-4h.01M-5-2h.01M0-5h.01M2 1h.01" />
          </g>
        ))}
      <g transform="translate(0 2)"><Twigs /></g>
    </svg>
  );
}
