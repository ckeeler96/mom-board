import type { ReactNode } from "react";
import type { Holiday } from "./theme";

/* What Home wears on holidays, drawn in the same 400 x 150 field as the garden. On a laptop only the lower half shows. */

const sprout = (x: number, y: number, size: number, children: ReactNode) => <g key={x} transform={`translate(${x} ${y}) scale(${size})`}>{children}</g>;
const HEART = "M0 4C-5 0-5-4-2.5-4-1-4 0-3 0-2 0-3 1-4 2.5-4 5-4 5 0 0 4Z";

const Fir = () => (
  <>
    <path className="trunk" d="M-2-6h4V0h-4Z" />
    <path className="fir" d="M0-44 9-29H5l8 12H8l8 12h-32l8-12h-5l8-12h-4Z" />
    <path className="snowcap" d="M0-44 4.5-36.5Q2-38 0-36-2-38-4.5-36.5ZM-13-17q4-3 7 0 3-3 6 0 3-3 6 0 4-3 7 0l-3.5-5h-19Z" />
  </>
);
const Lily = () => (
  <>
    <path className="stem" d="M0 0V-26" /><path className="leaf" d="M0-2C-9-6-13-16-11-24-4-18 0-11 0-2ZM0-5C8-8 12-16 10-23 3-17 0-11 0-5Z" />
    <path className="lily" d="M0-22C-5-27-7-33-14-37c7-2 9 0 11 2-1-5 1-8 3-10 2 2 4 5 3 10 2-2 4-4 11-2C7-33 5-27 0-22Z" />
    <path className="stamen" d="M0-26v-9M-1-26l-3-7M1-26l3-7" />
  </>
);
const Palm = () => (
  <>
    <path className="stem" d="M0 0Q2-24 10-46" />
    <path className="palm" d="M1-10C-8-12-14-20-16-28-8-26-1-20 2-14ZM2-18C-6-22-10-30-11-38-4-34 2-28 4-22ZM5-28C-1-34-3-42-2-49 3-44 7-38 7-32ZM3-14C11-13 19-18 23-25 14-26 7-22 4-18ZM4-23c8 0 15-5 18-12C14-35 8-31 6-26ZM7-33c6-2 11-7 12-14-6 1-11 6-12 11Z" />
  </>
);
const Wheat = () => (
  <>
    <path className="stem" d="M0 0Q1-20 0-34" />
    <path className="grain-ear" d="M0-50c3 4 3 7 0 10-3-3-3-6 0-10ZM-1-37c-5-1-7-4-7-8 5 1 7 4 7 8ZM1-37c5-1 7-4 7-8-5 1-7 4-7 8ZM-1-29c-5-1-7-4-7-8 5 1 7 4 7 8ZM1-29c5-1 7-4 7-8-5 1-7 4-7 8Z" />
  </>
);
const Pumpkin = () => (
  <>
    <path className="leaf" d="M-1-19c0-4 1-6 4-8l2 2c-2 2-2 3-2 6Z" />
    <ellipse className="pumpkin" cx="-8" cy="-9" rx="8" ry="9" /><ellipse className="pumpkin" cx="8" cy="-9" rx="8" ry="9" /><ellipse className="pumpkin" cx="0" cy="-10" rx="7.5" ry="10" />
  </>
);
const HeartFlower = ({ tone }: { tone: number }) => (
  <>
    <path className="stem" d="M0 0V-26" /><path className="leaf" d="M0-2C-9-6-11-14-10-20-4-16 0-10 0-2ZM0-4C7-7 9-13 9-18 3-15 0-10 0-4Z" />
    <path className={`tone-${tone}`} transform="translate(0 -31) scale(2.3)" d={HEART} />
  </>
);
const LittleFlag = () => (
  <>
    <path className="flagpole" d="M0 0V-46" /><path className="flag-white" d="M0-46h25v15H0Z" />
    <path className="flag-red" d="M0-46h25v3H0ZM0-40h25v3H0ZM0-34h25v3H0Z" /><path className="flag-blue" d="M0-46h11v9H0Z" />
  </>
);

type Spot = { x: number; y: number; size: number; tone: number };
/** What grows on Home that day, or null for the usual garden. */
export function holidayPlant(holiday: Holiday, { x, y, size, tone }: Spot, i: number): ReactNode {
  // Room for the manger and the tomb.
  if ((holiday === "christmas" || holiday === "easter") && Math.abs(x - 146) < 34) return <g key={x} />;
  switch (holiday) {
    case "christmas": return sprout(x, y, size * 0.95, <Fir />);
    case "easter": return i % 3 === 1 ? null : sprout(x, y, size, <Lily />);
    case "holyweek": return sprout(x, y, size * 0.9, <Palm />);
    case "thanksgiving": return sprout(x, i % 3 === 1 ? y - 2 : y, size, i % 3 === 1 ? <Pumpkin /> : <Wheat />);
    case "valentine": return sprout(x, y, size, <HeartFlower tone={tone} />);
    case "july4": return i % 4 === 2 ? sprout(x, y, size, <LittleFlag />) : null;
    default: return null;
  }
}

const Firework = ({ x, y, size, tone, wait }: { x: number; y: number; size: number; tone: number; wait: number }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    <g className={`firework tone-${tone}`} style={{ animationDelay: `${wait}s` }}>
      {Array.from({ length: 12 }, (_, i) => <path key={i} transform={`rotate(${i * 30})`} d={i % 2 ? "M0-7l1.3-11L0-20l-1.3 2Z" : "M0-9l1.6-15L0-27l-1.6 3Z"} />)}
      <circle r="2.5" />
    </g>
  </g>
);

/** Behind the hills. */
export function HolidaySky({ holiday, isDay }: { holiday: Holiday; isDay: boolean }) {
  if (holiday === "newyear" || holiday === "july4")
    return <>{[[92, 84, 0.75, 1, 0], [150, 78, 1, 3, 0.7], [196, 92, 0.6, 2, 1.4], [262, 80, 0.95, 1, 0.35], [338, 86, 1, 3, 1.05], [380, 74, 0.6, 2, 1.75]]
      .map(([x, y, size, tone, wait]) => <Firework key={x} {...{ x, y, size, tone, wait }} />)}</>;
  if (holiday === "christmas")
    return (
      <g className="bethlehem" transform="translate(146 76)">
        <path className="beam" d="M0 0-9 52H9Z" /><circle className="glow" r="11" />
        <path className="star" d="M0-14Q1.5-2.5 9 0 1.5 2.5 0 22-1.5 2.5-9 0-1.5-2.5 0-14Z" />
      </g>
    );
  if (holiday === "easter" && isDay) // the day's own sun, rising behind the tomb
    return (
      <g className="sunrise" transform="translate(146 100)">
        <circle className="glow" r="40" /><circle className="glow" r="28" /><circle className="orb" r="17" />
        {Array.from({ length: 9 }, (_, i) => <path key={i} transform={`rotate(${i * 20 - 80})`} d="M-1.5-30 0-46l1.5 16Z" />)}
      </g>
    );
  return null;
}

/** In front of the hills. */
export function HolidayScene({ holiday }: { holiday: Holiday }) {
  if (holiday === "christmas")
    return (
      <g className="stable" transform="translate(146 146)">
        <path className="inside" d="M-19-24h38V0h-38Z" /><circle className="glow" cy="-10" r="13" />
        <path className="timber" d="M-21-24h4V0h-4ZM17-24h4V0h-4ZM-27-22 0-38l27 16-2 3.5L0-33.5l-25 15Z" />
        <path className="straw" d="M-10-9q10-7 20 0l2-2 0 4H-12l0-4Z" /><path className="swaddling" d="M-6-10q0-4 5-4h5q4 0 4 4Z" /><circle className="halo" cx="-5" cy="-12.5" r="4.2" /><circle className="face" cx="-5" cy="-12.5" r="2.5" />
        <path className="timber" d="M-12-8h24l-3 5H-9ZM-8-3l-3 3M8-3l3 3" /><path className="legs" d="M-7-3l-3 3M7-3l3 3" />
      </g>
    );
  if (holiday === "easter")
    return (
      <g className="tomb" transform="translate(146 146)">
        <path className="rock" d="M-32 0C-34-22-20-38 0-38S34-22 32 0Z" /><path className="opening" d="M-13 0v-13a13 13 0 0 1 26 0V0Z" />
        <path className="linen" d="M-9-3h15q3 0 3 3H-9Z" /><circle className="stone" cx="25" cy="-12" r="12.5" /><path className="carved" d="M19-17q5-4 11 0M18-9q6 4 13-1" />
      </g>
    );
  if (holiday === "valentine")
    return <>{[[104, 78], [150, 92], [182, 74], [246, 84], [276, 72], [332, 80], [374, 92]].map(([x, y], i) => <path key={x} className={`drifting tone-${(i % 3) + 1}`} style={{ animationDelay: `${i * 0.6}s` }} transform={`translate(${x} ${y}) rotate(${(i % 3) * 14 - 14}) scale(${1 + (i % 3) * 0.35})`} d={HEART} />)}</>;
  if (holiday === "thanksgiving")
    return <>{[[98, 82], [132, 96], [170, 76], [222, 86], [268, 74], [316, 92], [352, 78], [384, 96]].map(([x, y], i) => <path key={x} className={`drifting tone-${(i % 3) + 1}`} style={{ animationDelay: `${i * 0.5}s` }} transform={`translate(${x} ${y}) rotate(${i * 47})`} d="M0-7C5-4 5 2 0 6-5 2-5-4 0-7ZM-.4 5h.8v5h-.8Z" />)}</>;
  return null;
}

/* ---------- What the buddy wears ---------- */

const Blossom = ({ x, y, tone, size = 1 }: { x: number; y: number; tone: number; size?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    {[0, 72, 144, 216, 288].map((turn) => <ellipse key={turn} className={`blossom tone-${tone}`} transform={`rotate(${turn})`} cy="-3.6" rx="2.6" ry="3.4" />)}
    <circle className="middle" r="2" />
  </g>
);

const hats: Record<Holiday, ReactNode> = {
  newyear: (
    <g transform="translate(50 20) scale(.84) translate(-50 -20)">
      <path className="tone-1" d="M35 20 50-20 65 20q-15-6-30 0Z" /><path className="tone-3" d="M39.5 8 42.5 0q8 3 14 8l1.5 5q-9-5-18.5-5ZM46-9.5 48-15l6 6 2 5q-5-4-10-5.5Z" />
      <path className="tone-3" d="M50-31l2.3 6 6.2 1.7-6.2 1.8L50-15l-2.3-6.5-6.2-1.8 6.2-1.7Z" />
    </g>
  ),
  valentine: (
    <>
      <path className="band" d="M28 23Q50 3 72 23M40 13Q36 5 37-2M60 13Q64 5 63-2" />
      <path className="tone-1" transform="translate(36 -8) rotate(-12) scale(2.3)" d={HEART} /><path className="tone-1" transform="translate(64 -8) rotate(12) scale(2.3)" d={HEART} />
    </>
  ),
  holyweek: (
    <>
      <path className="palm" d="M70 18C78 14 84 6 85-3 77 0 71 7 69 15ZM71 19c9 0 17-4 21-11-9-2-17 2-22 8Z" />
      <Blossom x={69} y={18} tone={1} size={1.3} /><Blossom x={60} y={14} tone={2} />
    </>
  ),
  easter: (
    <>
      <path className="vine" d="M27 24Q50 5 73 24" /><path className="leafy" d="M33 19l-4-6 7 3ZM45 13l-1-7 5 5ZM56 13l4-6 1 7ZM67 19l6-5-2 7Z" />
      <Blossom x={29} y={22} tone={2} /><Blossom x={39} y={16} tone={3} size={1.1} /><Blossom x={50} y={13} tone={4} size={1.4} /><Blossom x={61} y={16} tone={3} size={1.1} /><Blossom x={71} y={22} tone={2} />
    </>
  ),
  july4: (
    <>
      <path className="white" d="M36 15 33-18h34L64 15Z" /><path className="red" d="M36 15 33-18h5.7L41 15ZM45.5 15 44.5-18h5.5V15ZM54.5 15 55.5-18h5.8L59 15Z" />
      <path className="navy" d="M35 3h30l-1 11H36Z" /><path className="white" d="M50 3.8l1.3 3.2h3.4L52 9.2l1 3.4-3-2-3 2 1-3.4-2.7-2.2h3.4Z" /><ellipse className="navy" cx="50" cy="16.5" rx="25" ry="4.5" />
    </>
  ),
  thanksgiving: (
    <>
      <path className="felt" d="M37 15 41-14h18l4 29Z" /><path className="ribbon-band" d="M38.4 5h23.2l1.2 9H37.2Z" /><path className="buckle" d="M45.5 5.5h9v8h-9Z" /><ellipse className="felt" cx="50" cy="16.5" rx="25" ry="4.5" />
    </>
  ),
  christmas: (
    <>
      <path className="knit" d="M31 19C30-7 70-7 69 19Z" /><path className="stitch" d="M40 13q0-14 5-19M50 12V-7M60 13q0-14-5-19" />
      <rect className="cuff" x="28" y="12" width="44" height="9" rx="4.5" /><circle className="cuff" cx="50" cy="-8" r="6.5" />
    </>
  ),
};
/** Sits on her head, wherever her head is. */
export const HolidayHat = ({ holiday }: { holiday: Holiday }) => <g className="holiday-hat">{hats[holiday]}</g>;

/** Around her neck, in place of the bow. */
export const holidayWrap = (holiday: Holiday): ReactNode => holiday === "christmas" ? (
  <g className="holiday-hat">
    <path className="green-knit" d="M57 62l12 3-2 24-10-2Z" /><path className="stripes" d="M58 72l10 2M57.5 80l10 2" />
    <path className="green-knit" d="M27 53c12 9 34 9 46 0 3 5 2 9-2 11-12 6-30 6-42 0-4-2-5-6-2-11Z" /><path className="stripes" d="M38 58l-1.5 9M50 60v9M62 58l1.5 9" />
  </g>
) : null;
