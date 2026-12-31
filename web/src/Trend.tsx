import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { addDays, format, shortDay } from "./dates";

type Point = { day: string; value: number | null };

const HEIGHT = 150;
const EDGE = { left: 36, right: 12, top: 10, bottom: 24 };

/** The chart is drawn at its real size, so lines and words stay as crisp on a phone as on the Mac. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watcher.observe(ref.current!);
    return () => watcher.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Scores start at 40 unless one is lower, so a change of a few points shows. Bars always start at zero. */
function scale(values: number[], kind: "line" | "bars") {
  if (kind === "line") return Math.min(...values, 100) < 40 ? [0, 50, 100] : [40, 60, 80, 100];
  const top = Math.max(...values, 0);
  const step = [2, 4, 1000, 2000, 5000, 10_000, 20_000, 50_000].find((s) => top <= s * 3 && (top > 24 ? s >= 1000 : s < 1000)) ?? top / 3;
  return Array.from({ length: Math.max(2, Math.ceil(top / step)) + 1 }, (_, i) => i * step);
}

/** One number over time. Pointing at a day reads it out; choosing it shows that day on the whole page. */
export function Trend(props: {
  name: string; kind: "line" | "bars"; points: Point[];
  show: (n: number) => string; tick: (n: number) => string;
  unfinished?: string; // a day still adding up, left out of the average
  picked: string; pointed: string | null; onPoint: (day: string | null) => void; onPick: (day: string) => void;
}) {
  const { points, kind, show } = props;
  const [ref, width] = useWidth();
  const known = points.flatMap((p) => (p.value === null ? [] : [{ ...p, value: p.value }]));
  const counted = known.filter((p) => p.day !== props.unfinished);
  const average = counted.length ? counted.reduce((sum, p) => sum + p.value, 0) / counted.length : null;
  const averageText = average === null ? null : show(kind === "line" || average > 24 ? Math.round(average) : average);

  const ticks = scale(known.map((p) => p.value), kind);
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const slot = Math.max(0, width - EDGE.left - EDGE.right) / points.length;
  const x = (i: number) => EDGE.left + slot * (i + 0.5);
  const base = HEIGHT - EDGE.bottom;
  const y = (v: number) => base - ((v - low) / (high - low)) * (base - EDGE.top);

  const first = points[0].day;
  const last = points[points.length - 1].day;
  const reading = props.pointed ?? props.picked;
  const at = points.findIndex((p) => p.day === reading);
  const here = points[at];
  const readout = here?.value == null ? "–" : show(here.value);

  const dayUnder = (e: PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => {
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - EDGE.left) / slot);
    return points[Math.min(points.length - 1, Math.max(0, i))].day;
  };
  const step = (e: KeyboardEvent) => {
    const from = at < 0 ? last : reading;
    const to = { ArrowLeft: addDays(from, -1), ArrowRight: addDays(from, 1), Home: first, End: last }[e.key];
    if (!to) return;
    e.preventDefault();
    props.onPoint(null);
    if (to >= first && to <= last) props.onPick(to);
  };

  // A day without a number leaves a gap in the line rather than a guess.
  let line = "";
  points.forEach((p, i) => {
    if (p.value !== null) line += `${i && points[i - 1].value !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`;
  });
  const alone = (i: number) => points[i].value !== null && points[i - 1]?.value == null && points[i + 1]?.value == null;
  const bar = Math.min(24, Math.max(2, slot - 3));
  const marks = points.length <= 7 ? points.map((_, i) => i) : [0, 7, 14, 21, points.length - 1];

  return (
    <section className="card trend">
      <header>
        <h2>{props.name}</h2>
        <p className="readout">
          <strong>{readout}</strong>
          <small>{shortDay(reading)}</small>
        </p>
      </header>
      <div ref={ref}>
        {width > 0 && (
          <svg
            width={width} height={HEIGHT} tabIndex={0} role="slider" aria-label={`${props.name} by day`}
            aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={at < 0 ? points.length : at + 1}
            aria-valuetext={`${shortDay(reading)}: ${readout === "–" ? "no number" : readout}`}
            onPointerMove={(e) => props.onPoint(dayUnder(e))} onPointerLeave={() => props.onPoint(null)}
            onClick={(e) => { props.onPick(dayUnder(e)); if (matchMedia("(pointer: coarse)").matches) props.onPoint(null); }} onKeyDown={step}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line className="grid" x1={EDGE.left} x2={width - EDGE.right} y1={y(t)} y2={y(t)} />
                <text x={EDGE.left - 7} y={y(t) + 4} textAnchor="end">{props.tick(t)}</text>
              </g>
            ))}
            {marks.map((i) => (
              <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor={points.length > 7 && i === points.length - 1 ? "end" : points.length > 7 && i === 0 ? "start" : "middle"}>
                {format(points[i].day, points.length <= 7 ? { weekday: "short" } : { month: "short", day: "numeric" })}
              </text>
            ))}
            {at >= 0 && kind === "line" && <line className="here" x1={x(at)} x2={x(at)} y1={EDGE.top} y2={base} />}
            {kind === "bars" && points.map((p, i) => {
              if (!p.value) return null;
              const [left, top] = [x(i) - bar / 2, y(p.value)];
              const r = Math.min(4, bar / 2, base - top);
              return (
                <path key={p.day} className={i === at ? "bar on" : "bar"}
                  d={`M${left} ${base}V${top + r}q0-${r} ${r}-${r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${base}Z`} />
              );
            })}
            {average !== null && <line className="average" x1={EDGE.left} x2={width - EDGE.right} y1={y(average)} y2={y(average)} />}
            {kind === "line" && (
              <>
                <path className="line" d={line} />
                {points.map((p, i) => alone(i) && <circle key={p.day} className="spot" cx={x(i)} cy={y(p.value!)} r={3} />)}
                {here?.value != null && <circle className="spot on" cx={x(at)} cy={y(here.value)} r={5.5} />}
              </>
            )}
          </svg>
        )}
      </div>
      <p className="muted average-key"><i aria-hidden /> {averageText === null ? "No average yet" : `${points.length}-day average ${averageText}`}</p>
    </section>
  );
}
