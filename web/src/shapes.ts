import { geoCentroid, geoDistance, geoGraticule10, type GeoPath } from "d3-geo";
import isoCountries from "i18n-iso-countries";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import stateAtlas from "us-atlas/states-10m.json";
import worldAtlas from "world-atlas/countries-50m.json";

export type Point = [number, number]; // longitude, latitude
export type Land = {
  code?: string; name: string;
  fine: GeoJSON.Feature;
  rough: GeoJSON.Feature; middle: GeoJSON.Feature; // for while the globe is moving, seen from afar and from close by
  center: Point; reach: number; // everything in it is within this many radians of the center
};

export const graticule = geoGraticule10();

/** The same borders with far fewer points. Neighbours share their borders, so no gaps open up. */
function rougher<T extends Topology>(map: T, step: number): T {
  const { scale, translate } = map.transform!;
  const arcs = map.arcs.map((arc) => {
    let [x, y] = [0, 0];
    const points = arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
    const kept = [points[0]];
    for (const p of points.slice(1, -1)) {
      const last = kept[kept.length - 1];
      if (Math.hypot((p[0] - last[0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - last[1]) >= step) kept.push(p);
    }
    kept.push(points[points.length - 1]);
    // An island that would lose its shape keeps it.
    return kept.length < 5 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1] ? points : kept;
  });
  return { ...map, transform: undefined, arcs };
}

function lands(map: Topology, shapes: GeometryCollection, steps: [number, number], about: (shape: GeoJSON.Feature) => { code?: string; name: string }): Land[] {
  const all = (from: Topology) => (feature(from, shapes) as GeoJSON.FeatureCollection).features;
  const [rough, middle] = steps.map((step) => all(rougher(map, step)));
  return all(map).map((fine, i) => {
    const center = geoCentroid(fine) as Point;
    let reach = 0;
    const measure = (c: unknown): void => {
      if (typeof (c as number[])[0] === "number") reach = Math.max(reach, geoDistance(center, c as Point));
      else (c as unknown[]).forEach(measure);
    };
    measure((rough[i].geometry as GeoJSON.Polygon).coordinates);
    return { ...about(fine), fine, rough: rough[i], middle: middle[i], center, reach: reach + 0.02 };
  });
}

export const world = lands(worldAtlas, worldAtlas.objects.countries, [0.7, 0.2], (shape) => {
  const name = String(shape.properties?.name);
  // A country without a number in the map data (such as Somaliland) is drawn but can't be coloured.
  return { name, code: shape.id ? isoCountries.numericToAlpha2(String(shape.id)) : name === "Kosovo" ? "XK" : undefined };
});
export const states = lands(stateAtlas, stateAtlas.objects.states, [0.3, 0.12], (shape) => ({ name: String(shape.properties?.name), code: `US-${shape.id}` }))
  .filter((s) => Number(s.code!.slice(3)) <= 56) // territories are on the map as countries of their own
  .sort((a, b) => a.name.localeCompare(b.name));

/** Traces whatever is on the side of the globe being looked at; the rest is skipped. */
export function trace(all: Land[], path: GeoPath, context: CanvasRenderingContext2D, look: { center: Point; zoom: number; moving: boolean }, paint: (land: Land) => void) {
  const edge = look.zoom > 1.02 ? Math.asin(1 / look.zoom) : Math.PI / 2;
  for (const land of all) {
    if (geoDistance(land.center, look.center) > edge + land.reach) continue;
    context.beginPath();
    path(!look.moving ? land.fine : look.zoom < 2.2 ? land.rough : land.middle);
    paint(land);
  }
}

/** Turning by itself, a globe needs no more than 30 pictures a second. */
export const FRAME_MS = 1000 / 30 - 4;

/** Calls draw for every frame while it says there is more to do, and only looks in now and then while it doesn't. */
export function drawing(draw: (now: number) => boolean) {
  let [frame, timer] = [0, 0];
  const run = (now: number) => {
    if (draw(now)) frame = requestAnimationFrame(run);
    else timer = window.setTimeout(wake, 250);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const wake = () => {
    stop();
    frame = requestAnimationFrame(run);
  };
  wake();
  return { wake, stop };
}

/** Whether something is on the screen, so nothing is drawn that can't be seen. */
export function watchSeen(element: Element) {
  const state = { seen: true, stop: () => watcher.disconnect() };
  const watcher = new IntersectionObserver(([entry]) => { state.seen = entry.isIntersecting; });
  watcher.observe(element);
  return state;
}
