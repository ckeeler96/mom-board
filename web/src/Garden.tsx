import type { ReactNode } from "react";

/* What grows on Home, by the time of year. Drawn in a 400 x 150 field. */

export type Season = "spring" | "summer" | "fall" | "winter";
export const seasonOf = (day: string): Season => (["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"] as const)[Number(day.slice(5, 7)) - 1];

const Leaves = () => <path className="leaf" d="M0-2C-9-6-11-14-10-20-4-16 0-10 0-2ZM0-4C7-7 9-13 9-18 3-15 0-10 0-4Z" />;
const Stem = ({ tall }: { tall: number }) => <path className="stem" d={`M0 0V${-tall}`} />;
const around = (n: number, draw: (turn: number) => ReactNode) => Array.from({ length: n }, (_, i) => draw((i * 360) / n));

type Tone = { tone: number };
const Tulip = ({ tone }: Tone) => (
  <><Stem tall={26} /><Leaves /><path className={`petal tone-${tone}`} d="M-8-38c0 8 3 14 8 14s8-6 8-14c-3 1-4 3-5 4-1-3-2-5-3-6-1 1-2 3-3 6-1-1-2-3-5-4Z" /></>
);
const Daffodil = () => (
  <><Stem tall={30} /><Leaves /><g transform="translate(0 -34)">{around(6, (t) => <ellipse key={t} className="g-butter" cy="-6" rx="3.4" ry="5.6" transform={`rotate(${t})`} />)}<circle className="g-trumpet" r="4" /><circle className="g-throat" r="1.8" /></g></>
);
const Hyacinth = ({ tone }: Tone) => (
  <><path className="leaf" d="M-1 0C-10-8-11-20-9-28-4-18-1-10 0 0ZM1 0C10-8 11-20 9-28 4-18 1-10 0 0Z" />{[[-4, -14], [4, -14], [0, -18], [-5, -21], [5, -21], [0, -25], [-4, -28], [4, -28], [0, -32], [-2, -36], [2, -36]].map(([x, y]) => <circle key={`${x} ${y}`} className={`tone-${tone}`} cx={x} cy={y} r="3.3" />)}</>
);
const Coneflower = ({ tone }: Tone) => (
  <><Stem tall={34} /><Leaves /><g transform="translate(0 -36)">{[-62, -40, -18, 18, 40, 62].map((t) => <ellipse key={t} className={`tone-${tone}`} cy="7" rx="2.7" ry="7.6" transform={`rotate(${t})`} />)}<ellipse className={`tone-${tone}`} cy="7" rx="2.7" ry="7.6" /><path className="g-cone" d="M-6 1C-6-6 6-6 6 1 3 3-3 3-6 1Z" /></g></>
);
const Hydrangea = ({ tone }: Tone) => (
  <><Stem tall={20} /><path className="leaf" d="M0-6C-8-4-15-8-17-15-9-16-2-12 0-6ZM0-6C8-4 15-8 17-15 9-16 2-12 0-6Z" /><g transform="translate(0 -28)">{[[-8, 3], [0, 5], [8, 3], [-11, -3], [-4, -2], [4, -2], [11, -3], [-7, -9], [0, -8], [7, -9], [-3, -13], [4, -13]].map(([x, y], i) => <circle key={`${x} ${y}`} className={i % 4 === 1 ? "g-pale" : tone === 1 ? "tone-2" : "g-blue"} cx={x} cy={y} r="4.3" />)}</g></>
);
const Lavender = () => (
  <>{[-9, -3, 4, 10].map((lean, i) => <g key={lean} transform={`rotate(${lean * 1.5})`}><Stem tall={24 + (i % 2) * 5} />{[0, 4, 8, 12].map((up) => <ellipse key={up} className="g-lavender" cy={-24 - (i % 2) * 5 - up} rx={3 - up / 9} ry="2.7" />)}</g>)}</>
);
const Susan = () => (
  <><Stem tall={32} /><Leaves /><g transform="translate(0 -36)">{around(10, (t) => <ellipse key={t} className="g-gold" cy="-6.5" rx="2.3" ry="5" transform={`rotate(${t})`} />)}<circle className="g-cone" r="3.6" /></g></>
);
const Mum = ({ tone }: Tone) => (
  <><path className="leaf" d="M0 0C-12-2-17-9-15-17-6-18 0-10 0 0ZM0 0C12-2 17-9 15-17 6-18 0-10 0 0Z" />{[[-9, -17], [9, -17], [0, -22]].map(([x, y]) => <g key={x} transform={`translate(${x} ${y})`}>{around(9, (t) => <ellipse key={t} className={`tone-${tone}`} cy="-4.4" rx="2" ry="4" transform={`rotate(${t})`} />)}<circle className="g-gold" r="2.4" /></g>)}</>
);
const Grass = () => (
  <>{[-20, -9, 3, 14, 25].map((lean, i) => <g key={lean} transform={`rotate(${lean})`}><path className="g-straw" d={`M0 0Q${lean / 8}-18 0-${34 + (i % 2) * 8}`} /><ellipse className="g-plume" cy={-36 - (i % 2) * 8} rx="2.2" ry="7" /></g>)}</>
);
const Berries = () => (
  <><path className="g-twig" d="M0 0Q-2-18-9-34M-3-15Q4-24 9-37M-6-25-14-30M4-26l8-2" />{[[-9, -35], [-6, -26], [-14, -31], [9, -38], [4, -27], [12, -29], [0, -20], [-3, -13]].map(([x, y]) => <circle key={`${x} ${y}`} className="g-berry" cx={x} cy={y} r="2.9" />)}</>
);
const Spruce = () => (
  <><path className="trunk" d="M-2-6h4V0h-4Z" /><path className="fir" d="M0-44 9-29H5l8 12H8l8 12h-32l8-12h-5l8-12h-4Z" /><path className="snowcap" d="M0-44 4.5-36.5Q2-38 0-36-2-38-4.5-36.5ZM-13-17q4-3 7 0 3-3 6 0 3-3 6 0 4-3 7 0l-3.5-5h-19Z" /></>
);

const beds: Record<Season, ((p: Tone) => ReactNode)[]> = {
  spring: [Tulip, Daffodil, Hyacinth, Tulip], summer: [Coneflower, Hydrangea, Lavender, Susan],
  fall: [Mum, Grass, Susan, Mum], winter: [Berries, Spruce, Berries, Grass],
};

/** Bare ground behind the bluebird and beside the birdhouse, so both stand out. */
export const spots = Array.from({ length: 15 }, (_, i) => ({ x: 14 + i * 27 + (i % 3) * 5, y: 153 - (i % 4) * 5, size: 0.95 + ((i * 7) % 5) * 0.12, tone: (i % 3) + 1 })).filter((_, i) => i !== 9 && i !== 10);

export function Plant({ season, spot: { x, y, size, tone }, i }: { season: Season; spot: (typeof spots)[number]; i: number }) {
  const Kind = beds[season][(i * 3 + Math.floor(i / 4)) % 4];
  return <g transform={`translate(${x} ${y}) scale(${size * (season === "winter" ? 0.85 : 1.05)})`}><Kind tone={tone} /></g>;
}

const Dogwood = () => <>{around(4, (t) => <path key={t} className="b-dogwood" d="M0 0C-7-4-7-11-2-13L0-11.5 2-13C7-11 7-4 0 0Z" transform={`rotate(${t})`} />)}<circle className="g-gold" r="2.2" /></>;
const Leaf = () => <path className="b-leaf" d="M0 0C-7-5-6-14 0-19 6-14 7-5 0 0Z" />;

/** A dogwood branch over the top corner: flowers, leaves, turning, then snow and berries. */
export function Branch({ season }: { season: Season }) {
  const buds = [[24, 42, -80], [47, 41, 15], [73, 25, -30], [90, 60, 200], [105, 53, 120], [108, 32, 5], [134, 27, 0], [138, 50, 190], [152, 41, 110], [160, 19, -10], [184, 12, 20], [168, -1, -40]];
  return (
    <svg className={`branch season-${season}`} viewBox="0 0 220 80" aria-hidden>
      <path className="b-wood" d="M222-4C184 12 146 24 108 32 78 38 52 42 24 42" /><path className="b-wood thin" d="M126 27C116 42 104 52 90 60M172 15C160 32 150 42 138 50M84 37 74 26M178 12l-10-14" />
      {season === "winter" && <path className="b-snow" d="M222-8C184 8 146 20 108 28 78 34 52 38 24 39q40 0 66-5 24-2 38-9 24-4 40-13 28-8 54-19Z" />}
      {buds.map(([x, y, turn], i) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(${turn}) scale(${0.8 + (i % 3) * 0.12})`}>
          {season === "winter" ? <circle className="g-berry" r="3.6" /> : season === "spring" ? (i % 3 === 2 ? <g transform="scale(.6)"><Leaf /></g> : <Dogwood />) : <><Leaf /><g transform="rotate(48) scale(.8)"><Leaf /></g></>}
        </g>
      ))}
    </svg>
  );
}
