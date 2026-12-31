declare module "world-atlas/countries-50m.json" {
  const atlas: import("topojson-specification").Topology<{
    countries: import("topojson-specification").GeometryCollection;
  }>;
  export default atlas;
}
declare module "@fontsource-variable/*";
declare module "us-atlas/states-10m.json" {
  const atlas: import("topojson-specification").Topology<{
    states: import("topojson-specification").GeometryCollection;
  }>;
  export default atlas;
}
