import { geoCentroid, geoDistance, geoInterpolate, geoOrthographic, geoPath } from "d3-geo";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Live, Status, TravelMap } from "./api";
import { format } from "./dates";
import { drawing, FRAME_MS, graticule, type Point, states, trace, watchSeen, world } from "./shapes";

type Route = { key: string; flight?: number; points: Point[]; names: string[]; day: string; status: Status; title: string };

const HOME: Point = [-90, 32];
const FLIGHT_MS = 7000;
const MAX_ZOOM = 9;

const at = (p: { lat: number; lon: number }): Point => [p.lon, p.lat];

/** Every flight and drive, as one kind of line to follow. */
const routesOf = (map: TravelMap): Route[] => [
  ...map.routes.map((f) => ({
    key: `f${f.id}`, flight: f.id, points: [at(f.origin), at(f.destination)], names: [f.origin.city, f.destination.city], day: f.departs_local,
    status: f.status, title: `${f.origin.city} to ${f.destination.city}`,
  })),
  ...map.drives.map((d) => ({
    key: `d${d.id}`, points: d.stops.map(at), names: d.stops.map((s) => s.name), day: d.first_day,
    status: d.status, title: d.stops.map((s) => s.name).join(" to "),
  })),
].sort((a, b) => a.day.localeCompare(b.day));

/** The point a given fraction of the way along the whole line. */
function along(points: Point[], fraction: number): Point {
  const lengths = points.slice(1).map((p, i) => geoDistance(points[i], p));
  let left = lengths.reduce((a, b) => a + b, 0) * Math.min(Math.max(fraction, 0), 1);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] || i === lengths.length - 1)
      return geoInterpolate(points[i], points[i + 1])(lengths[i] ? Math.min(left / lengths[i], 1) : 0);
    left -= lengths[i];
  }
  return points[0];
}

/** Where to look: as close as the whole route allows, so short trips are easy to see too. */
function viewOf(route: Route): { center: Point; zoom: number } {
  const center = route.flight
    ? along(route.points, 0.5)
    : (geoCentroid({ type: "MultiPoint", coordinates: route.points }) as Point);
  const reach = Math.max(...route.points.map((p) => geoDistance(center, p)));
  const zoom = reach < Math.PI / 2 ? 0.72 / Math.max(Math.sin(reach), 0.001) : 1;
  return { center, zoom: Math.min(Math.max(zoom, 1), MAX_ZOOM) };
}

type Props = {
  map: TravelMap; live: Live[]; onShow: (key?: string) => void;
  only?: string[]; // play just these, in order, until onAll
  onAll: () => void;
};

export function Globe({ map, live, onShow, only, onAll }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [index, setIndex] = useState(0);

  const flying = only ? [] : live.filter((l) => l.position && l.phase === "en_route");
  const routes = useMemo(() => routesOf(map), [map]);
  // What's ahead first, then past trips from the newest back.
  const tour = useMemo(
    () => only
      ? routes.filter((r) => only.includes(r.key))
      : [...routes.filter((r) => r.status === "planned"), ...routes.filter((r) => r.status === "been").reverse()],
    [routes, only],
  );
  useEffect(() => {
    setIndex(0);
    if (only && !matchMedia("(prefers-reduced-motion: reduce)").matches) setPaused(false);
  }, [only]);
  const airborne = flying.length ? routes.find((r) => r.flight === flying[0].flight_id) : undefined;
  const turn = tour.length ? index % tour.length : 0;
  const current: Route | undefined = airborne ?? tour[turn];
  const shownKey = current?.key;
  useEffect(() => onShow(shownKey), [shownKey, onShow]);
  const go = (by: number) => setIndex((turn + by + tour.length) % tour.length);

  // The drawing loop reads the latest values from here, so it never has to restart.
  const now = { map, routes, flying, current, paused, only, airborne: !!airborne, touring: tour.length > 1, atEnd: turn >= tour.length - 1 };
  const scene = useRef(now);
  scene.current = now;

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext("2d")!;
    const projection = geoOrthographic().clipAngle(90);
    const path = geoPath(projection, context);
    let center: Point | null = null;
    let zoom = 1;
    let progress = 0.5;
    let shown: string | undefined;
    let last = performance.now();
    let dragging: { x: number; y: number } | null = null;
    let heldUntil = 0;
    let drawn = "";
    let drawnMap: TravelMap | null = null;
    let drawnAt = 0;
    let drawnRough = false;
    let playedAll = false; // every trip has had its turn: rest on the first one
    let played: string[] | undefined;
    const view = watchSeen(element);

    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();

    const line = (coordinates: Point[]) => {
      context.beginPath();
      path({ type: "LineString", coordinates });
    };

    const visible = (p: Point) => geoDistance(p, [-projection.rotate()[0], -projection.rotate()[1]]) < Math.PI / 2 - 0.02;

    const pin = (p: Point, fill: string, radius: number) => {
      const xy = visible(p) && projection(p);
      if (!xy) return;
      context.beginPath();
      const [x, y, r] = [xy[0], xy[1] + radius * 0.2, radius * 1.7];
      context.moveTo(x, y + r);
      context.bezierCurveTo(x - r * 1.7, y - r * 0.1, x - r * 0.8, y - r * 1.4, x, y - r * 0.4);
      context.bezierCurveTo(x + r * 0.8, y - r * 1.4, x + r * 1.7, y - r * 0.1, x, y + r);
      context.closePath();
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 1.5;
      context.strokeStyle = color("--globe-sea");
      context.stroke();
    };

    const plane = (here: Point, ahead: Point) => {
      const a = visible(here) && projection(here);
      const b = projection(ahead);
      if (!a || !b) return;
      context.save();
      context.translate(a[0], a[1]);
      context.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
      context.beginPath();
      // An airliner from above, nose pointing right.
      const outline = [[17, 0], [14.5, -1.8], [10, -2.2], [5, -2.2], [-4, -14], [-7.5, -14], [-3, -2.2], [-11, -1.9], [-14.5, -6], [-17, -6], [-15, 0]];
      for (const [x, y] of outline) context.lineTo(x, y);
      for (const [x, y] of [...outline].reverse()) context.lineTo(x, -y);
      context.closePath();
      context.fillStyle = "#fff";
      context.strokeStyle = color("--globe-sea");
      context.lineWidth = 1.5;
      context.stroke();
      context.fill();
      context.restore();
    };

    const car = (here: Point, ahead: Point) => {
      const [a, b] = [projection(here), projection(ahead)];
      if (!a || !b) return;
      context.save();
      context.translate(a[0], a[1]);
      if (a[0] !== b[0] || a[1] !== b[1]) context.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
      context.fillStyle = "#fff";
      context.strokeStyle = color("--globe-sea");
      context.lineWidth = 1.5;
      context.beginPath();
      context.roundRect(-11, -6, 22, 12, 4);
      context.fill();
      context.stroke();
      context.fillStyle = color("--globe-sea");
      context.fillRect(2, -4, 3, 8); // windshield
      context.fillRect(-8, -4, 2, 8);
      context.restore();
    };

    /** Names beside the stops, skipping any that would cover another. */
    const labels = (route: Route, size: number) => {
      context.font = '700 13px "Nunito Variable", sans-serif';
      context.lineWidth = 3.5;
      context.lineJoin = "round";
      context.strokeStyle = color("--globe-sea");
      context.fillStyle = "#fff";
      const used: number[][] = [];
      route.points.forEach((p, i) => {
        const xy = visible(p) && projection(p);
        if (!xy) return;
        const width = context.measureText(route.names[i]).width;
        const left = xy[0] + 10 + width > size - 20 ? xy[0] - 10 - width : xy[0] + 10;
        const box = [left, xy[1] - 9, left + width, xy[1] + 9];
        if (used.some((u) => box[0] < u[2] && box[2] > u[0] && box[1] < u[3] && box[3] > u[1])) return;
        used.push(box);
        context.strokeText(route.names[i], left, xy[1] + 4.5);
        context.fillText(route.names[i], left, xy[1] + 4.5);
      });
    };

    const draw = (moving: boolean) => {
      const { map, routes, flying, current } = scene.current;
      const size = element.clientWidth;
      const ratio = window.devicePixelRatio || 1;
      if (element.width !== Math.round(size * ratio)) {
        element.width = element.height = Math.round(size * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size, size);
      projection.translate([size / 2, size / 2]).scale((size / 2 - 6) * zoom).rotate([-center![0], -center![1]]);

      // Zoomed in, the view stays inside the same circle.
      context.save();
      context.beginPath();
      context.arc(size / 2, size / 2, size / 2 - 5, 0, 2 * Math.PI);
      context.clip();
      context.beginPath();
      path({ type: "Sphere" });
      context.fillStyle = color("--globe-sea");
      context.fill();
      context.beginPath();
      path(graticule);
      context.strokeStyle = color("--globe-grid");
      context.lineWidth = 0.5;
      context.stroke();
      const look = { center: center!, zoom, moving };
      const paints = { been: color("--been"), planned: color("--planned"), none: color("--globe-land") };
      context.strokeStyle = color("--globe-sea");
      context.lineWidth = 0.5;
      trace(world, path, context, look, ({ code }) => {
        context.fillStyle = paints[(code && map.countries[code]) || "none"];
        context.fill();
        context.stroke();
      });
      if (zoom > 1.5) {
        context.globalAlpha = Math.min(1, zoom - 1.5) * 0.6;
        trace(states, path, context, look, () => context.stroke());
        context.globalAlpha = 1;
      }
      for (const route of routes) {
        line(route.points);
        context.strokeStyle = "#fff";
        context.globalAlpha = route.key === current?.key ? 1 : 0.4;
        context.lineWidth = route.key === current?.key ? 2.5 : 1.25;
        context.stroke();
        context.globalAlpha = 1;
      }
      for (const place of map.places) pin(at(place), "#fff", 4);
      for (const route of routes) for (const point of route.points) pin(point, "#fff", 3.5);

      if (flying.length) {
        for (const l of flying) {
          const route = routes.find((r) => r.flight === l.flight_id);
          if (route) plane(at(l.position!), route.points[1]);
        }
      } else if (current) {
        const p = Math.min(progress, 0.985);
        const [here, ahead] = [along(current.points, p), along(current.points, p + 0.015)];
        if (zoom > 1.5) labels(current, size);
        if (current.flight) plane(here, ahead);
        else car(here, ahead);
      }
      context.restore();
    };

    const tick = (now: number) => {
      if (!view.seen) return false;
      if (!dragging && now - last < FRAME_MS) return true;
      const step = Math.min(now - last, 100);
      last = now;
      const s = scene.current;
      if (s.current?.key !== shown) {
        shown = s.current?.key;
        progress = s.paused ? 0.5 : 0;
        heldUntil = 0;
      }
      if (s.only !== played) [played, playedAll] = [s.only, false];
      const goal = s.flying[0]?.position
        ? { center: at(s.flying[0].position), zoom: 1 }
        : s.current ? viewOf(s.current) : { center: HOME, zoom: 1 };
      const target = goal.center;
      if (!center) {
        center = [target[0], target[1]];
        zoom = goal.zoom;
      }
      if (!dragging && now > heldUntil) {
        const ease = s.paused ? 1 : 1 - Math.exp(-step / 500);
        const turn = ((target[0] - center[0] + 540) % 360) - 180;
        center = [center[0] + turn * ease, center[1] + (target[1] - center[1]) * ease];
        zoom += (goal.zoom - zoom) * ease;
      }
      if (!s.paused && !s.airborne && s.current) {
        progress += step / FLIGHT_MS;
        if (playedAll && progress >= 0.5) {
          playedAll = false;
          progress = 0.5;
          setPaused(true);
        } else if (progress > 1.15) {
          progress = 0;
          playedAll = s.atEnd;
          if (s.touring) setIndex((i) => (s.atEnd ? 0 : i + 1));
        }
      }
      // Nothing moved: save the battery.
      const state = [center.map((c) => c.toFixed(3)), zoom.toFixed(3), progress.toFixed(4), element.clientWidth, devicePixelRatio,
        document.documentElement.dataset.theme, document.documentElement.dataset.mode].join();
      // Rough while it moves; once it has been still for a moment, one more picture with every detail.
      const changed = state !== drawn;
      if (changed) drawnAt = now;
      if (changed || s.map !== drawnMap || (drawnRough && now - drawnAt > 150)) {
        draw(changed);
        drawnRough = changed;
        drawn = state;
        drawnMap = s.map;
      }
      return !s.paused || !!dragging || drawnRough;
    };

    const down = (e: PointerEvent) => {
      dragging = { x: e.clientX, y: e.clientY };
      loop.wake();
      element.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging || !center) return;
      const perPixel = 115 / element.clientWidth / zoom;
      center = [
        center[0] - (e.clientX - dragging.x) * perPixel,
        Math.max(-85, Math.min(85, center[1] + (e.clientY - dragging.y) * perPixel)),
      ];
      dragging = { x: e.clientX, y: e.clientY };
    };
    const up = () => {
      dragging = null;
      // Stay where it was dragged for a while; when paused, until play is pressed.
      heldUntil = scene.current.paused ? Infinity : performance.now() + 6000;
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    const loop = drawing(tick);
    return () => {
      loop.stop();
      view.stop();
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
    };
  }, []);

  const caption = airborne
    ? `Now flying to ${map.routes.find((f) => f.id === airborne.flight)?.destination.city}`
    : current
      ? `${current.title}, ${format(current.day, { month: "short", day: "numeric", year: "numeric" })}`
      : "Your flights and road trips will appear here";
  return (
    <figure className="globe">
      <canvas ref={canvas} role="img" aria-label={`Globe. ${caption}. ${map.totals.countries_been} countries visited.`} />
      {current && !airborne && (
        <div className="globe-controls">
          {tour.length > 1 && <button className="icon-button" aria-label="Previous on the globe" onClick={() => go(-1)}><ChevronLeft /></button>}
          <button className="icon-button" aria-label={paused ? "Play" : "Pause"} onClick={() => setPaused(!paused)}>
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          {tour.length > 1 && <button className="icon-button" aria-label="Next on the globe" onClick={() => go(1)}><ChevronRight /></button>}
        </div>
      )}
      <figcaption>
        <span>{caption}{tour.length > 1 && !airborne && <small> · {turn + 1} of {tour.length}</small>}</span>
        {only && <button className="button small" onClick={onAll}>Show all</button>}
      </figcaption>
      <p className="legend"><i className="been" /> Been <i className="planned" /> Planned</p>
    </figure>
  );
}
