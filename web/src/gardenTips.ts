import type { Forecast, Frost } from "./api";
import { format, toDate } from "./dates";

/* What to do outside this week: garden jobs by the town's usual frost dates and forecast, birds by its region.
 * Worked out right here. Without a town, there's a general tip for each month. */

export type Tip = { kind: "weather" | "garden" | "birds"; text: string; /** Nothing to do about it, so no button to add it to the to-dos. */ news?: true };
type Where = { name: string; country: string; lat: number; lon: number; frost: Frost | null; forecast: Forecast | null };

const YEAR = 365;
/** Days into the year, for "04-08" or a whole date. */
const dayOf = (day: string) => Math.round((Date.UTC(2001, Number(day.slice(-5, -3)) - 1, Math.min(Number(day.slice(-2)), 28)) - Date.UTC(2001, 0, 1)) / 864e5) + Math.max(0, Number(day.slice(-2)) - 28);
const since = (from: number, to: number) => (((to - from) % YEAR) + YEAR) % YEAR;
/** "early April" rather than an exact day, since no two years are alike. */
export function around(day: number) {
  const date = new Date(Date.UTC(2001, 0, 1 + (((day % YEAR) + YEAR) % YEAR)));
  const n = date.getUTCDate();
  return `${n <= 10 ? "early " : n <= 20 ? "mid-" : "late "}${date.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}`;
}
const weeks = (days: number) => (days < 11 ? "about a week" : `about ${Math.round(days / 7)} weeks`);

/* ---------- The garden ---------- */

const MONTHLY = [
  "Look through seed catalogs and sketch this year's beds", "Prune shrubs that bloom in summer, before they bud",
  "Start tomatoes and peppers indoors, 6 to 8 weeks before the last frost", "Sow peas, lettuce and spinach while it's cool",
  "Plant tomatoes and basil once nights stay above 50°", "Mulch the beds, and water deeply in the early morning",
  "Cut spent flowers to keep the zinnias and coneflowers blooming", "Sow lettuce, kale and carrots for fall",
  "Plant perennials and shrubs while the soil is still warm", "Plant tulip and daffodil bulbs",
  "Rake fallen leaves onto the beds as free mulch", "Water evergreens well before the ground freezes",
];

function byFrost(today: number, frost: { first: string; last: string }, month: number, forecast: Forecast | null) {
  const [first, last] = [dayOf(frost.first), dayOf(frost.last)];
  // The numbers for a usual year never talk over what this week is really like.
  const nights = forecast ? [...forecast.days.slice(0, 7).map((d) => d.low), ...forecast.hours.map((h) => h.temp)] : [];
  const coldest = nights.length ? Math.min(...nights) : null;
  const seedlings = coldest !== null && coldest <= 36 ? "Keep seedlings indoors until this cold spell has passed" : "Let seedlings get used to the outdoors, a few hours a day";
  const lastFrost = `The last frost is usually in ${around(last)}`;
  if (since(last, today) < since(last, first)) {
    // Between the last frost and the first
    const [gone, left] = [since(last, today), since(today, first)];
    if (gone < 10) return `Most years the last frost is over by now. ${seedlings}`;
    if (left <= 14) return `The first frost is usually in ${around(first)}. Bring in houseplants and pick the last tomatoes`;
    if (left <= 50) return `Plant perennials and shrubs while the soil is warm. The first frost is usually ${weeks(left)} away`;
    if (left <= 90) return `Sow lettuce, kale and carrots for fall. The first frost is usually ${weeks(left)} away`;
    if (gone < 45) {
      if (coldest !== null && coldest < 50) return `Hold the tomatoes and basil a little longer. A night near ${Math.round(coldest)}° is coming, and they like 50° or more`;
      return coldest === null ? "Plant tomatoes and basil once nights stay above 50°" : "Plant tomatoes, basil and zinnias. Nights look warm enough all week";
    }
    return month % 2 ? "Cut spent flowers to keep the zinnias and coneflowers blooming" : "Mulch the beds to hold in moisture and keep weeds down";
  }
  const [gone, left] = [since(first, today), since(today, last)];
  if (left <= 14) return `${lastFrost}. ${seedlings}`;
  if (left <= 42) return `Sow peas, lettuce and spinach outside. The last frost is usually ${weeks(left)} away, and they don't mind the cold`;
  if (left <= 70) return `Start tomatoes and peppers indoors. The last frost is usually ${weeks(left)} away`;
  if (left <= 85) return "Prune shrubs that bloom in summer, before they bud";
  if (gone <= 35) return since(first, last) < 110 ? "Set out pansies and greens, which like the cool. Chill tulip bulbs in the fridge before planting" : "Plant tulip and daffodil bulbs before the ground freezes";
  if (gone <= 60) return "Rake leaves onto the beds as free mulch, and water evergreens before the ground freezes";
  return `Look through seed catalogs. ${lastFrost}, so there's time to plan`;
}

/** Where it hardly ever freezes, the calendar runs differently. */
function frostFree({ lon, lat, country }: Where, month: number) {
  if (country === "US" && lon > -98 && lon < -79 && lat < 31)
    return month >= 8 || month <= 1 ? "It rarely freezes here, so the cool months are for vegetables: plant tomatoes, beans and greens"
      : month <= 4 ? "Harvest and mulch before the summer heat sets in" : "Too hot for tomatoes now. Try okra, sweet potatoes and southern peas";
  if (country === "US" && lon < -114 && lon > -125)
    return month >= 9 || month <= 1 ? "It rarely freezes here, so plant lettuce, kale and broccoli while the rains come"
      : month <= 4 ? "Plant tomatoes, squash and basil as the days warm up" : "Water deeply in the early morning, and mulch to hold it in";
  return "It rarely freezes here, so something can always grow. Mulch the beds, and water in the early morning";
}

/* ---------- The birds ---------- */

const NECTAR = "1 part sugar, 4 parts water, no dye";
const EAST = [
  "Keep fresh water out. In a freeze it's as welcome as food", "Clean out the birdhouses. Bluebirds and chickadees start looking early",
  "Listen for cardinals singing from the treetops at dawn", "Go easy on trimming hedges now, since many birds are building nests",
  "Cardinals are nesting, so check shrubs for nests before trimming", "See a fledgling on the ground? A parent is usually close by",
  "Change the birdbath water every couple of days", "Leave some coneflower seed heads for the goldfinches",
  "Leave hummingbird feeders up until two weeks after the last visit", "Fill the feeder with black oil sunflower seeds, a cardinal's favorite",
  "Scatter some seed on the ground for the juncos and sparrows", "Look for cardinals at dawn and dusk. They're often first and last at the feeder",
];
const NORTH_PLAINS = [...EAST];
NORTH_PLAINS[2] = "Watch for the first robins and meadowlarks";
NORTH_PLAINS[4] = "Many birds are nesting, so check shrubs for nests before trimming";
NORTH_PLAINS[9] = "Fill the feeder with black oil sunflower seeds for the chickadees and nuthatches";
NORTH_PLAINS[11] = "Hang some suet. Chickadees and woodpeckers need the energy in the cold";
const PACIFIC = [
  "Anna's hummingbirds can stay all winter. Keep the feeder clean, and thaw it on frosty mornings", "Clean out the birdhouses. Chickadees and bluebirds start looking early",
  `Rufous hummingbirds are passing through. Fill the feeder: ${NECTAR}`, "Go easy on trimming hedges now, since many birds are building nests",
  "Watch for orioles and black-headed grosbeaks", "See a fledgling on the ground? A parent is usually close by",
  "Change the birdbath water every couple of days", "Keep the birdbath full. Late summer is dry, and every bird needs a drink",
  "Leave some seed heads standing for the goldfinches", "White-crowned sparrows are back for the winter. Scatter some seed on the ground",
  "Fill the feeder with black oil sunflower seeds for the chickadees and finches", "Hang some suet for the bushtits, which arrive in a whole flock at once",
];
const MOUNTAIN = [
  "Hang some suet. Chickadees and nuthatches need the energy in the cold", "Clean out the birdhouses before the bluebirds are back",
  "Watch for the first mountain bluebirds", `Broad-tailed and black-chinned hummingbirds are on their way. Get a feeder ready: ${NECTAR}`,
  "Many birds are nesting, so check shrubs for nests before trimming", "See a fledgling on the ground? A parent is usually close by",
  "Rufous hummingbirds pass through now, and they guard a feeder fiercely. A second one helps", "Change the birdbath water every couple of days",
  "Leave some seed heads standing for the finches", "In bear country, wait to put seed feeders out until the bears are asleep",
  "Scatter some seed on the ground for the juncos", "Keep fresh water out. In a freeze it's as welcome as food",
];
const DESERT = [
  "Watch for white-crowned sparrows and Gambel's quail feeding on the ground", "Hummingbirds are already nesting in the warm valleys. Keep a feeder filled",
  "Cactus wrens are building nests, so leave the cholla alone for now", `Black-chinned hummingbirds are back. Fill the feeder: ${NECTAR}`,
  "Look for quail families, with chicks running in a line", "Keep a shallow dish of water in the shade. In this heat it beats any seed",
  "Refill the water early in the day, and change the hummingbird nectar every day or two", "Hummingbird migration is building. Hang a second feeder if you can",
  "Keep the hummingbird feeders up. Many are still passing through", "White-crowned sparrows are back for the winter. Scatter some seed on the ground",
  "Fill the feeder with nyjer or sunflower seeds for the lesser goldfinches", "Leave a hummingbird feeder up. A few stay all winter in the warm valleys",
];
const ANYWHERE = [
  "Keep fresh water out. In a freeze it's as welcome as food", "Clean out the birdhouses before the first visitors look around",
  "Listen at dawn. More birds join the singing every week", "Go easy on trimming hedges now, since many birds are building nests",
  "Many birds are nesting, so check shrubs for nests before trimming", "See a fledgling on the ground? A parent is usually close by",
  "Change the birdbath water every couple of days", "Keep the birdbath full. Late summer can be dry",
  "Leave some seed heads standing for the finches", "Clean the feeders and fill them before the cold comes",
  "Scatter some seed for the birds that feed on the ground", "Look at dawn and dusk, when feeders are busiest",
];

function birds({ country, lat, lon }: Where, today: number, month: number) {
  if (!["US", "CA"].includes(country) || lat < 24.4 || lat > 54 || lon < -128) return ANYWHERE[month];
  if (lon > -102) {
    // Ruby-throated hummingbirds move north with the spring: mid-March on the Gulf Coast, May near Canada.
    const arrive = 71 + (lat - 30) * 3.9;
    if (today >= arrive - 18 && today < arrive) return `Hummingbirds usually get here in ${around(arrive)}. Hang the feeder a little early: ${NECTAR}`;
    if (today >= arrive && today < arrive + 14) return `Hummingbirds should be arriving. Keep the feeder fresh: ${NECTAR}`;
    if (lat >= 36 && today >= arrive + 14 && today < arrive + 32) return "Watch for Baltimore orioles. Half an orange on a branch can bring them in";
    if (lat < 31 && (month === 10 || month === 0)) return "Leave a hummingbird feeder up. A few stay all winter near the Gulf Coast";
    return (lat > 47 || (lat > 42 && lon < -98) ? NORTH_PLAINS : EAST)[month];
  }
  return (lon < -117 ? PACIFIC : lat < 36 ? DESERT : MOUNTAIN)[month];
}

/* ---------- The weather ---------- */

const snowy = (code: number) => (code >= 71 && code <= 77) || code === 85 || code === 86;
const deg = (n: number) => `${Math.round(n)}°`;

/** The one thing in the coming days that a gardener or bird lover should act on, if there is one. */
function outlook({ days, hours }: Forecast, today: string, growing: boolean): string | { news: string } | null {
  const soon = days.slice(0, 4);
  if (!soon.length) return null;
  const name = (day: string) => (day === today ? "today" : `on ${format(day, { weekday: "long" })}`);
  const night = hours.length ? Math.min(...hours.map((h) => h.temp)) : null;
  // Frost settles on plants a few degrees before the air itself is freezing.
  if (growing && night !== null && night <= 36) return `Frost is possible in the next 24 hours, with a low of ${deg(night)}. Cover tender plants before dark`;
  const cold = growing && soon.slice(1).find((d) => d.low <= 35);
  if (cold) return `Frost is possible ${name(cold.day)}, with a low of ${deg(cold.low)}. Have a sheet ready for tender plants`;
  const wind = soon.slice(0, 2).find((d) => d.wind >= 28);
  if (wind) return `Windy ${name(wind.day)}, up to ${Math.round(wind.wind)} mph. Take down the feeders and stake anything tall`;
  const snow = soon.slice(0, 2).find((d) => snowy(d.code) && (d.rain ?? 0) >= 50);
  if (snow) return `Snow is likely ${name(snow.day)}. Fill the feeders first, and brush them clear afterward`;
  if (soon[0].high <= 32) return "Below freezing all day. Put out fresh water, which birds have a hard time finding";
  const hot = soon.slice(0, 2).find((d) => d.high >= 92);
  if (hot) return `${deg(hot.high)} ${name(hot.day)}. Water the garden before the morning heats up`;
  const rain = growing && soon.slice(0, 2).find((d) => (d.rain ?? 0) >= 60);
  if (rain) return { news: `Rain is likely ${name(rain.day)}, so the garden can skip a watering` };
  const week = days.slice(0, 5);
  if (growing && week.length === 5 && week.every((d) => (d.rain ?? 0) < 30) && Math.max(...week.map((d) => d.high)) >= 75) return "Hardly any rain is expected for five days. Water deeply, early in the morning";
  return null;
}

export function gardenTips(today: string, place: Where | null): Tip[] {
  // South of the equator the seasons are turned around.
  const month = (toDate(today).getMonth() + (place && place.lat < 0 ? 6 : 0)) % 12;
  if (!place) return [{ kind: "garden", text: MONTHLY[month] }, { kind: "birds", text: ANYWHERE[month] }];
  const day = dayOf(today);
  const { frost, forecast } = place;
  const dated = frost?.first && frost.last ? { first: frost.first, last: frost.last } : null;
  const growing = dated ? since(dayOf(dated.last) - 28, day) < since(dayOf(dated.last) - 28, dayOf(dated.first) + 10) : frost ? true : month >= 3 && month <= 9;
  const weather = forecast && outlook(forecast, today, growing);
  return [
    ...(!weather ? [] : typeof weather === "string" ? [{ kind: "weather" as const, text: weather }] : [{ kind: "weather" as const, text: weather.news, news: true as const }]),
    { kind: "garden", text: dated ? byFrost(day, dated, month, forecast) : frost ? frostFree(place, month) : MONTHLY[month] },
    { kind: "birds", text: birds(place, day, month) },
  ];
}
