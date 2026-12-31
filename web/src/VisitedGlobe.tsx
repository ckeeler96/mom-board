import { geoContains, geoDistance, geoOrthographic, geoPath } from "d3-geo";
import { MapPin, Minus, Plus } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import isoCountries from "i18n-iso-countries";
import { type Status, type TravelMap, useSave } from "./api";
import { drawing, FRAME_MS, graticule, type Point, states, trace, watchSeen, world } from "./shapes";
import { Buddy } from "./Buddy";
import { still, useCelebration } from "./Extras";
import { countryName } from "./Towns";
import { ErrorText } from "./ui";

type Mark = Status | "no" | null;

const DC = "US-11";
const usa = states.map((s) => ({ name: s.name, code: s.code! }));
const stateNames = Object.fromEntries(usa.map((s) => [s.code, s.name]));
const lands = world.filter((w) => w.code !== "US");
const everything = [...lands, ...states];
const countries = [...Object.keys(isoCountries.getAlpha2Codes()), "XK"].filter((c, i, all) => c !== "US" && all.indexOf(c) === i)
  .map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name));
const nameOf = (code: string) => stateNames[code] ?? countryName(code);
const plain = (text: string) => text.normalize("NFD").replace(/[^\p{L}\p{N} ]/gu, "").toLowerCase();

/** The state or country at a point. Next to an island too small to hit, the island counts. */
function placeAt(p: Point, near: number) {
  const hit = [...states, ...lands].find((l) => l.code && geoDistance(l.center, p) <= l.reach && geoContains(l.fine, p));
  if (hit) return hit.code;
  const close = lands.filter((l) => l.code).map((l) => ({ code: l.code, away: geoDistance(l.center, p) })).sort((a, b) => a.away - b.away)[0];
  return close.away < near ? close.code : undefined;
}

/** What her flights, drives and pinned towns say about each state. */
function statesFromTrips(map: TravelMap) {
  const stops = [
    ...map.routes.flatMap((f) => [f.origin, f.destination].map((p) => ({ ...p, status: f.status }))),
    ...map.drives.flatMap((d) => d.stops.map((p) => ({ ...p, status: d.status }))),
    ...map.places,
  ].filter((p) => p.country === "US");
  const found: Record<string, Status> = {};
  for (const stop of stops) {
    const state = states.find((s) => geoContains(s.fine, [stop.lon, stop.lat]))?.code;
    if (state && found[state] !== "been") found[state] = stop.status;
  }
  return found;
}

export function VisitedGlobe({ map, onPin }: { map: TravelMap; onPin: () => void }) {
  const [as, setAs] = useState<Status>("been");
  const [last, setLast] = useState("");
  const [search, setSearch] = useState("");
  const [marked, setMarked] = useState<Record<string, Mark>>({}); // just tapped, until it's saved
  const save = useSave(undefined, "visited");
  const fromTrips = useMemo(() => ({ ...map.from_trips, ...statesFromTrips(map) }), [map.from_trips, map.routes, map.drives, map.places]);

  const status = (code: string): Status | undefined => {
    const own = code in marked ? marked[code] : map.visited[code];
    if (own === "no") return undefined;
    return own ?? fromTrips[code];
  };
  const toggle = (code: string) => {
    const off = status(code) === as;
    const mark: Mark = !off ? as : code in fromTrips ? "no" : null; // "no" keeps a trip from filling it in again
    setMarked((now) => ({ ...now, [code]: mark }));
    setLast(`${nameOf(code)}${off ? " removed from your map" : as === "been" ? ": been there" : ": want to go"}`);
    save.mutate({ method: "PUT", path: `/travel/visited/${code}`, body: { status: mark } }, { onSettled: () => setMarked({}) }); // only runs for the newest tap
  };

  const seen = usa.filter((s) => s.code !== DC && status(s.code) === "been").length;
  const statesBeen = usa.some((s) => status(s.code) === "been");
  const abroad = countries.filter((c) => status(c.code));
  const been = abroad.filter((c) => status(c.code) === "been").length + (statesBeen || fromTrips.US === "been" ? 1 : 0);
  const wanted = abroad.filter((c) => status(c.code) === "planned").length + usa.filter((s) => status(s.code) === "planned").length;
  const celebration = useCelebration("states", seen, 50);
  const words = plain(search.trim());
  const found = words ? countries.filter((c) => plain(c.name).includes(words)).slice(0, 14) : abroad;
  const chip = (code: string, name: string) => {
    const now = status(code);
    return (
      <button key={code} className={`bubble place-chip${now ? " on" : ""}`} aria-pressed={!!now}
        aria-label={`${name}${now ? `, ${now === "been" ? "been" : "want to go"}` : ""}`} onClick={() => toggle(code)}>
        {now && <i className={now} aria-hidden />}{name}
      </button>
    );
  };
  const brush = (
    <div className="tabs" role="group" aria-label="Tapping a place marks it as">
      <button aria-pressed={as === "been"} onClick={() => setAs("been")}><i className="been" aria-hidden />Been</button>
      <button aria-pressed={as === "planned"} onClick={() => setAs("planned")}><i className="planned" aria-hidden />Want to go</button>
    </div>
  );
  return (
    <>
      <section className="world my-map">
        <Spinning pins={map.places.map((p) => [p.lon, p.lat] as Point)} status={status} onTap={toggle}>{brush}</Spinning>
        <div className="world-side">
          <div>
            <h2>Where have you been?</h2>
            <p>Spin the globe and tap a state or country. Tap it again to remove it.</p>
          </div>
          <p className="tapped" role="status">{last || "Places from your trips are already filled in."}</p>
          <ErrorText error={save.error} />
          <div className="crew">
            <dl className="totals">
              <div><dd>{seen}</dd><dt>of 50 states</dt></div>
              <div><dd>{been}</dd><dt>{been === 1 ? "country" : "countries"}</dt></div>
              {wanted > 0 && <div><dd>{wanted}</dd><dt>to go to</dt></div>}
            </dl>
            <Buddy outfit="shades" />
          </div>
        </div>
      </section>
      <section className="card places-card">
        <header className="card-head">
          <h2>Pick from a list</h2>
          <button className="button small" onClick={onPin}><MapPin size={16} aria-hidden /> Pin a town</button>
        </header>
        <p className="muted">Tapping marks a place as <strong>{as === "been" ? "been" : "want to go"}</strong>, the same as on the globe.</p>
        <h3>Countries and territories</h3>
        <input type="search" aria-label="Find a country" placeholder="Find a country" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="bubbles">{found.map((c) => chip(c.code, c.name))}</div>
        {words && !found.length && <p className="muted">No country by that name.</p>}
        <h3>US states</h3>
        <div className="bubbles">{usa.map((s) => chip(s.code, s.name))}</div>
      </section>
      {celebration}
    </>
  );
}

/** A globe to flick, zoom and tap. It turns slowly by itself until it's touched. */
function Spinning(props: { pins: Point[]; status: (code: string) => Status | undefined; onTap: (code: string) => void; children: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const zoomBy = useRef<(factor: number) => void>(() => {});
  const latest = useRef(props);
  latest.current = props;
  const dirty = useRef(true);
  const wake = useRef(() => {});
  useEffect(() => { // every render may have changed a colour
    dirty.current = true;
    wake.current();
  });

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext("2d")!;
    const projection = geoOrthographic().clipAngle(90);
    const path = geoPath(projection, context);
    const css = getComputedStyle(document.documentElement);
    let [lon, lat, zoom, aim] = [-96, 34, 1.35, 1.35];
    let speed: Point = [0, 0]; // degrees a millisecond, left over from a flick
    let idle = !still();
    const rest = performance.now() + 30_000; // then it stops, to save the battery
    let [last, width, theme] = [performance.now(), 0, ""];
    const fingers = new Map<number, Point>();
    let press: { x: number; y: number; at: number } | null = null;
    let [moved, spread] = [0, 0];
    let [changedAt, rough] = [0, false];
    const view = watchSeen(element);

    const place = () => {
      const size = element.clientWidth;
      projection.translate([size / 2, size / 2]).scale((size / 2 - 6) * zoom).rotate([-lon, -lat]);
      return size;
    };
    const draw = (moving: boolean) => {
      const color = (name: string) => css.getPropertyValue(name).trim();
      const size = place();
      const ratio = window.devicePixelRatio || 1;
      if (element.width !== Math.round(size * ratio)) element.width = element.height = Math.round(size * ratio);
      const [sea, land, colors] = [color("--globe-sea"), color("--globe-land"), { been: color("--been"), planned: color("--planned") }];
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size, size);
      context.save();
      context.beginPath();
      context.arc(size / 2, size / 2, size / 2 - 5, 0, 2 * Math.PI);
      context.clip();
      context.fillStyle = sea;
      context.fill();
      context.beginPath();
      path(graticule);
      context.strokeStyle = color("--globe-grid");
      context.lineWidth = 0.5;
      context.stroke();
      context.strokeStyle = sea;
      context.lineWidth = 0.8;
      trace(everything, path, context, { center: [lon, lat], zoom, moving }, ({ code }) => {
        const status = code && latest.current.status(code);
        context.fillStyle = status ? colors[status] : land;
        context.fill();
        context.stroke();
      });
      for (const pin of latest.current.pins) {
        const xy = geoDistance(pin, [lon, lat]) < Math.PI / 2 - 0.02 && projection(pin);
        if (!xy) continue;
        context.beginPath();
        context.arc(xy[0], xy[1], 4.5, 0, 2 * Math.PI);
        context.fillStyle = "#fff";
        context.fill();
        context.stroke();
      }
      context.restore();
    };
    const turn = (dx: number, dy: number) => {
      const perPixel = 115 / element.clientWidth / zoom;
      lon -= dx * perPixel;
      lat = Math.max(-85, Math.min(85, lat + dy * perPixel));
      dirty.current = true;
    };
    const tick = (now: number) => {
      if (!view.seen) return false;
      if (!fingers.size && now - last < FRAME_MS) return true;
      const step = Math.min(now - last, 100);
      last = now;
      if (!fingers.size) {
        if (idle && now < rest) {
          lon += step * 0.004;
          dirty.current = true;
        } else if (Math.abs(speed[0]) + Math.abs(speed[1]) > 0.02) {
          turn(speed[0] * step, speed[1] * step);
          const slow = Math.exp(-step / 450);
          speed = [speed[0] * slow, speed[1] * slow];
        }
      }
      if (Math.abs(aim - zoom) > 0.002) {
        zoom += (aim - zoom) * (still() ? 1 : 1 - Math.exp(-step / 120));
        dirty.current = true;
      }
      const look = `${document.documentElement.dataset.theme} ${document.documentElement.dataset.mode}`;
      // Rough while it moves; once it has been still for a moment, one more picture with every detail.
      const changed = dirty.current || width !== element.clientWidth || look !== theme;
      if (changed) changedAt = now;
      else if (!rough) return fingers.size > 0; // nothing changed: save the battery
      else if (now - changedAt < 150) return true;
      [dirty.current, width, theme, rough] = [false, element.clientWidth, look, changed];
      draw(changed);
      return true;
    };
    zoomBy.current = (factor) => {
      idle = false;
      aim = Math.min(12, Math.max(1, aim * factor));
      wake.current();
    };

    const apart = () => {
      const [a, b] = [...fingers.values()];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const down = (e: PointerEvent) => {
      if (e.button) return;
      element.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      idle = false;
      speed = [0, 0];
      wake.current();
      if (fingers.size === 1) [press, moved] = [{ x: e.clientX, y: e.clientY, at: performance.now() }, 0];
      else [press, spread] = [null, apart()]; // two fingers: a pinch, never a tap
    };
    let movedAt = 0;
    const move = (e: PointerEvent) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size > 1) {
        const now = apart();
        if (spread) aim = zoom = Math.min(12, Math.max(1, zoom * (now / spread)));
        spread = now;
        dirty.current = true;
        return;
      }
      const [dx, dy] = [e.clientX - before[0], e.clientY - before[1]];
      moved = Math.max(moved, press ? Math.hypot(e.clientX - press.x, e.clientY - press.y) : 99);
      if (moved < 6) return;
      turn(dx, dy);
      const time = Math.max(4, performance.now() - movedAt);
      movedAt = performance.now();
      speed = time < 60 ? [speed[0] * 0.6 + (dx / time) * 0.4, speed[1] * 0.6 + (dy / time) * 0.4] : [0, 0];
    };
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      if (performance.now() - movedAt > 80 || still()) speed = [0, 0]; // it was held still before letting go
      if (e.type !== "pointerup" || !press || moved >= 6 || performance.now() - press.at > 700) return;
      const size = place();
      const box = element.getBoundingClientRect();
      const [x, y] = [e.clientX - box.left, e.clientY - box.top];
      if (Math.hypot(x - size / 2, y - size / 2) > size / 2 - 5) return;
      const p = projection.invert!([x, y]);
      // Off the edge of the world, turning the point back into a place gives a different spot.
      const back = p && projection(p);
      if (!p || !back || Math.hypot(back[0] - x, back[1] - y) > 1) return;
      const code = placeAt(p as Point, 12 / projection.scale());
      if (code) latest.current.onTap(code);
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // a pinch on the trackpad; plain scrolling still moves the page
      e.preventDefault();
      idle = false;
      aim = Math.min(12, Math.max(1, aim * Math.exp(-e.deltaY / 100)));
      wake.current();
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener("wheel", wheel, { passive: false });
    const loop = drawing(tick);
    wake.current = loop.wake;
    return () => { // the listeners go with the canvas
      loop.stop();
      view.stop();
    };
  }, []);

  return (
    <figure className="globe">
      <canvas ref={canvas} role="img" aria-label="Globe of the places you've been. The list below has the same places as buttons." />
      <div className="globe-controls">
        {props.children}
        <button className="icon-button" aria-label="Zoom out" onClick={() => zoomBy.current(1 / 1.6)}><Minus /></button>
        <button className="icon-button" aria-label="Zoom in" onClick={() => zoomBy.current(1.6)}><Plus /></button>
      </div>
    </figure>
  );
}
