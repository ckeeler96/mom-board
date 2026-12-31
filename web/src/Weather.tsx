import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Droplet, type LucideIcon, Moon, Plus, Sun, TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { type Forecast, type Town, useGet, useSave, type Weather, type WeatherAlert, type WeatherPlace } from "./api";
import { clock, format } from "./dates";
import { Buddy } from "./Buddy";
import { TownField, townArea } from "./Towns";
import { useTabs } from "./tabs";
import { DeleteButton, Dialog, ErrorText } from "./ui";

/** Open-Meteo's weather codes, in plain words. */
function sky(code: number, day = true): { words: string; icon: LucideIcon; wet?: "rain" | "snow" } {
  if (code === 0) return { words: day ? "Sunny" : "Clear", icon: day ? Sun : Moon };
  if (code <= 2) return { words: "Partly cloudy", icon: day ? CloudSun : CloudMoon };
  if (code === 3) return { words: "Cloudy", icon: Cloud };
  if (code <= 48) return { words: "Foggy", icon: CloudFog };
  if (code === 56 || code === 57 || code === 66 || code === 67) return { words: "Freezing rain", icon: CloudRain, wet: "rain" };
  if (code <= 55) return { words: "Drizzle", icon: CloudDrizzle, wet: "rain" };
  if (code <= 65) return { words: code === 65 ? "Heavy rain" : "Rain", icon: CloudRain, wet: "rain" };
  if (code <= 77) return { words: code === 75 ? "Heavy snow" : "Snow", icon: CloudSnow, wet: "snow" };
  if (code <= 82) return { words: "Showers", icon: CloudRain, wet: "rain" };
  if (code <= 86) return { words: "Snow showers", icon: CloudSnow, wet: "snow" };
  return { words: "Thunderstorms", icon: CloudLightning, wet: "rain" };
}

const deg = (n: number) => `${Math.round(n)}°`;
const hourName = (time: string) => new Date(time).toLocaleTimeString("en-US", { hour: "numeric" });

export const useWeather = (enabled = true) =>
  useGet<Weather>("/weather", { enabled, refetchInterval: (query) => (query.state.data?.checking ? 2000 : 5 * 60_000) });

/** What falls on the tulips on Home. */
export function useFalling() {
  const now = useWeather(useTabs()("weather")).data?.places[0]?.forecast?.now;
  return now && sky(now.code).wet;
}

/** Dressed for whatever it's doing there. */
function BuddyOutside({ now }: { now: Forecast["now"] }) {
  const wet = !!sky(now.code).wet;
  return (
    <Buddy
      className="outside-buddy" night={!now.is_day} umbrella={wet}
      outfit={now.feels <= 40 ? "scarf" : now.is_day && now.code <= 2 ? "shades" : undefined}
    />
  );
}

/** The one thing worth knowing before walking out the door. */
function advice({ now, days, hours }: Forecast) {
  const [today] = days;
  const wet = Math.max(0, ...hours.slice(0, 12).map((h) => h.rain ?? 0));
  if (sky(now.code).wet === "snow" || hours.slice(0, 12).some((h) => sky(h.code).wet === "snow" && (h.rain ?? 0) >= 40)) return "Snow boots kind of day.";
  if (sky(now.code).wet === "rain" || wet >= 50) return "Take an umbrella.";
  if (now.feels <= 32) return "Bundle up, it feels freezing out.";
  if (now.is_day && today && (today.uv ?? 0) >= 6) return "Wear sunscreen today.";
  if (now.feels >= 95) return "Stay cool and drink lots of water.";
  return null;
}

function Now({ forecast }: { forecast: Forecast }) {
  const { now, days } = forecast;
  const { words, icon: Icon } = sky(now.code, now.is_day);
  return (
    <div className="weather-now">
      <Icon size={52} strokeWidth={1.6} aria-hidden />
      <p className="big">{deg(now.temp)}</p>
      <p><strong>{words}</strong><small>{days[0] && `High ${deg(days[0].high)}, low ${deg(days[0].low)}`}</small></p>
    </div>
  );
}

const Days = ({ days }: { days: Forecast["days"] }) => (
  <ul className="list weather-days">
    {days.map((d, i) => {
      const { words, icon: Icon } = sky(d.code);
      return (
        <li key={d.day}>
          <span>{i === 0 ? "Today" : format(d.day, { weekday: "short", ...(i > 6 && { month: "short", day: "numeric" }) })}</span>
          <Icon size={22} role="img" aria-label={words} />
          <Rain chance={d.rain} />
          <span className="range"><b>{deg(d.high)}</b> <span className="muted">{deg(d.low)}</span></span>
        </li>
      );
    })}
  </ul>
);

const Rain = ({ chance }: { chance: number | null }) => (
  <span className="rain">{!!chance && chance >= 10 && <><Droplet size={13} aria-hidden /><span className="sr-only">Chance of rain or snow </span>{chance}%</>}</span>
);

/** The coming days side by side, for the small card on Home. */
const NextDays = ({ days }: { days: Forecast["days"] }) => (
  <ul className="next-days">
    {days.map((d) => {
      const { words, icon: Icon } = sky(d.code);
      return (
        <li key={d.day}>
          <small>{format(d.day, { weekday: "short" })}</small>
          <Icon size={22} role="img" aria-label={words} />
          <span><b>{deg(d.high)}</b> <span className="muted">{deg(d.low)}</span></span>
          <Rain chance={d.rain} />
        </li>
      );
    })}
  </ul>
);

/** Beside the date in Home's banner, so it's the first thing on a phone too. */
export function WeatherGlance() {
  const now = useWeather().data?.places[0]?.forecast?.now;
  return now ? <> · <a href="#weather">{deg(now.temp)}, {sky(now.code, now.is_day).words.toLowerCase()}</a></> : null;
}

/** On Home: right now, a tip and the next few days. Asks for a town until there is one. */
export function WeatherCard() {
  const { data } = useWeather();
  if (!data?.enabled) return null;
  const place = data.places[0];
  if (!place)
    return (
      <section className="card">
        <h2>Weather</h2>
        <p className="muted">Pick your town to see the forecast here.</p>
        <a className="button" href="#weather">Choose a town</a>
      </section>
    );
  const { forecast } = place;
  const tip = forecast && advice(forecast);
  return (
    <section className="card">
      <header className="card-head"><h2>{place.name}</h2><a href="#weather">Weather</a></header>
      {place.alerts.map((a) => <p key={a.event} className="weather-alert"><TriangleAlert size={18} aria-hidden /> <a href="#weather">{a.event}</a></p>)}
      {forecast ? <><Now forecast={forecast} />{tip && <p>{tip}</p>}<NextDays days={forecast.days.slice(1, 5)} /></>
        : <p className="muted">{place.failed ? "The forecast can't be reached right now." : "Getting the forecast…"}</p>}
    </section>
  );
}

export function WeatherPage() {
  const { data, error } = useWeather();
  const [chosen, setChosen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const add = useSave<WeatherPlace>((place) => {
    setChosen(place.id);
    setAdding(false);
  });
  const pick = ({ name, region, country, lat, lon }: Town) =>
    add.mutate({ method: "POST", path: "/weather/places", body: { name, region, country, lat, lon } });
  const place = data?.places.find((p) => p.id === chosen) ?? data?.places[0];
  return (
    <>
      <header className="page-head">
        <h1>Weather</h1>
        {data && data.places.length > 1 && (
          <div className="tabs">
            {data.places.map((p) => <button key={p.id} aria-pressed={p === place} onClick={() => setChosen(p.id)}>{p.name}</button>)}
          </div>
        )}
        {place && <button className="button primary push" onClick={() => setAdding(true)}><Plus size={18} /> Place</button>}
      </header>
      <ErrorText error={error} />
      {data && !data.enabled && <p className="muted">Weather is turned off in the board's .env file.</p>}
      {data?.enabled && !place && (
        <section className="card narrow">
          <h2>Where are you?</h2>
          <TownField label="Your town" onPick={pick} />
          <ErrorText error={add.error} />
          <Buddy className="corner" />
        </section>
      )}
      {place && <PlaceWeather key={place.id} place={place} isMain={place === data!.places[0]} />}
      {data?.enabled && (
        <small>
          Forecasts by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a>. US warnings by
          the <a href="https://www.weather.gov/" target="_blank" rel="noreferrer">National Weather Service</a>.
        </small>
      )}
      {adding && (
        <Dialog title="Add a place" onClose={() => setAdding(false)}>
          <TownField label="Town" autoFocus onPick={pick} />
          <ErrorText error={add.error} />
        </Dialog>
      )}
    </>
  );
}

function PlaceWeather({ place, isMain }: { place: WeatherPlace; isMain: boolean }) {
  const save = useSave();
  const path = `/weather/places/${place.id}`;
  const { forecast } = place;
  const today = forecast?.days[0];
  const tip = forecast && advice(forecast);
  return (
    <>
      {place.alerts.map((a) => <Alert key={a.event} alert={a} />)}
      {place.alerts_known === false && <p className="muted">Severe weather warnings can't be checked right now. See <a href="https://www.weather.gov/" target="_blank" rel="noreferrer">weather.gov</a>.</p>}
      {!forecast && <section className="card"><h2>{place.name}</h2><p className="muted">{place.failed ? "The forecast can't be reached right now. It will be tried again in a couple of minutes." : "Getting the forecast…"}</p><Buddy className="corner" /></section>}
      {forecast && (
        <div className="home-grid">
          <div className="stack">
            <section className="card">
              <header className="card-head">
                <div className="grow"><h2>{place.name}</h2><p className="muted">{townArea(place)}</p></div>
                <BuddyOutside now={forecast.now} />
              </header>
              <Now forecast={forecast} />
              {tip && <p>{tip}</p>}
              <dl className="weather-facts">
                <div><dt>Feels like</dt><dd>{deg(forecast.now.feels)}</dd></div>
                <div><dt>Wind</dt><dd>{Math.round(forecast.now.wind)} mph</dd></div>
                <div><dt>Humidity</dt><dd>{forecast.now.humidity}%</dd></div>
                {today?.uv != null && <div><dt>Highest UV</dt><dd>{Math.round(today.uv)}</dd></div>}
                {today && <div><dt>Sunrise</dt><dd>{clock(today.sunrise)}</dd></div>}
                {today && <div><dt>Sunset</dt><dd>{clock(today.sunset)}</dd></div>}
              </dl>
              {place.failed && <small>These numbers are {forecast.minutes_old} minutes old. Newer ones can't be reached right now.</small>}
            </section>
            <section className="card">
              <h2>Next 24 hours</h2>
              <ul className="weather-hours" tabIndex={0} aria-label="Hour by hour">
                {forecast.hours.map((h, i) => {
                  const { words, icon: Icon } = sky(h.code, !!h.is_day);
                  return <li key={h.time}><small>{i === 0 ? "Now" : hourName(h.time)}</small><Icon size={24} role="img" aria-label={words} /><b>{deg(h.temp)}</b><Rain chance={h.rain} /></li>;
                })}
              </ul>
            </section>
          </div>
          <section className="card"><h2>Next {forecast.days.length} days</h2><Days days={forecast.days} /></section>
        </div>
      )}
      <div className="row wrap">
        {!isMain && <button className="button small" disabled={save.isPending} onClick={() => save.mutate({ method: "POST", path: `${path}/main` })}>Show on Home</button>}
        <DeleteButton label={`Remove ${place.name}`} busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
      </div>
      <ErrorText error={save.error} />
    </>
  );
}

function Alert({ alert }: { alert: WeatherAlert }) {
  return (
    <section className={`weather-alert card${alert.severe ? " severe" : ""}`} role={alert.severe ? "alert" : undefined}>
      <h2><TriangleAlert size={22} aria-hidden /> {alert.event}</h2>
      <p>{alert.headline}</p>
      {alert.advice && <p className="notes-text">{alert.advice}</p>}
      {alert.details && <details><summary>Details</summary><p className="notes-text">{alert.details}</p></details>}
    </section>
  );
}
