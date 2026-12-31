import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type RecapYear, useGet } from "./api";
import { Buddy } from "./Buddy";
import { custom } from "./custom";
import { still } from "./Extras";
import { Dialog, ErrorText } from "./ui";

const SECONDS = 6;
const n = (value: number) => value.toLocaleString("en-US");
const some = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;

type Scene = { big: string; line: string; more?: ReactNode };

/** One scene for everything the year held. What didn't happen simply isn't in the film. */
function scenes(r: RecapYear): Scene[] {
  const { books, chapters, habits, travel, meals } = r;
  const countries = travel.countries.map((c) => new Intl.DisplayNames(["en"], { type: "region" }).of(c));
  const miles = travel.miles_flown + travel.miles_driven;
  const hours = Math.round(r.focus_minutes / 60);
  return [
    chapters.count > 0 && { big: n(chapters.count), line: `${chapters.count === 1 ? "chapter" : "chapters"} of the Bible read`, more: chapters.most && `The most from ${chapters.most}.` },
    books.count > 0 && {
      big: n(books.count), line: `${books.count === 1 ? "book" : "books"} finished${books.goal ? `, with a goal of ${books.goal}` : ""}`,
      more: books.favorites.length > 0 && <>Loved the most: {books.favorites.map((b) => b.title).join(", ")}.</>,
    },
    (travel.trips.length > 0 || miles > 0) && {
      big: miles ? n(miles) : n(travel.trips.length), line: miles ? "miles traveled" : travel.trips.length === 1 ? "trip" : "trips",
      more: <>{travel.trips.slice(0, 4).join(", ")}{countries.length > 1 && <span>{countries.length} countries: {countries.slice(0, 6).join(", ")}{countries.length > 6 && " and more"}.</span>}</>,
    },
    r.goals.length > 0 && { big: n(r.goals.length), line: r.goals.length === 1 ? "goal reached" : "goals reached", more: r.goals.slice(0, 4).join(", ") },
    r.todos > 0 && { big: n(r.todos), line: r.todos === 1 ? "to-do done" : "to-dos done" },
    habits.done > 0 && { big: n(habits.done), line: habits.done === 1 ? "habit checked off" : "habits checked off", more: habits.best && `“${habits.best.name}” the most: ${some(habits.best.days, "day")}.` },
    r.water.glasses > 0 && { big: n(r.water.glasses), line: r.water.glasses === 1 ? "glass of water" : "glasses of water", more: r.water.gallons > 0 && `That's about ${some(r.water.gallons, "gallon")}.` },
    meals.home > 0 && { big: n(meals.home), line: meals.home === 1 ? "meal planned at home" : "meals planned at home", more: meals.most && `${meals.most.title} came up ${meals.most.times} times.` },
    r.focus_minutes > 0 && { big: hours ? n(hours) : n(r.focus_minutes), line: `${hours ? (hours === 1 ? "hour" : "hours") : r.focus_minutes === 1 ? "minute" : "minutes"} of focus` },
    r.great_days > 0 && { big: n(r.great_days), line: r.great_days === 1 ? "great day" : "great days", more: r.notes > 0 && `And ${some(r.notes, "note")} written to remember them by.` },
    r.events > 0 && { big: n(r.events), line: r.events === 1 ? "thing on the calendar" : "things on the calendar" },
  ].filter((s) => !!s);
}

/** The year as a little film. Plays by itself, unless she asked her Mac for less motion. */
export function Recap({ year, onClose }: { year: number; onClose: () => void }) {
  const { data, error } = useGet<RecapYear>(`/recap/${year}`);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(!still());
  const middle = data ? scenes(data) : [];
  const last = middle.length + 1;
  useEffect(() => {
    if (!data || !playing || at >= last) return;
    const timer = setTimeout(() => setAt(at + 1), SECONDS * 1000);
    return () => clearTimeout(timer);
  });
  const scene = middle[at - 1];
  return (
    <Dialog title={`${year} wrapped`} onClose={onClose}>
      <ErrorText error={error} />
      {data && (
        <div className={`film film-${at % 4}`}>
          <div className="film-bars" aria-hidden>{Array.from({ length: last + 1 }, (_, i) => <i key={i} className={i < at ? "seen" : i === at ? (playing && at < last ? "now" : "seen") : ""} />)}</div>
          <div key={at} className="scene" role="status">
            {at === 0 ? (
              <><strong>{year}</strong><p>{!middle.length ? "Nothing to look back on yet. It fills up as the year goes." : data.so_far ? "Your year so far" : "What a year it was"}</p></>
            ) : scene ? (
              <><strong>{scene.big}</strong><p>{scene.line}</p>{scene.more && <div className="more-line">{scene.more}</div>}</>
            ) : (
              <>{custom.celebration && <span className="film-finale" aria-hidden>{custom.celebration()}</span>}<Buddy /><p>{!middle.length ? "The best is still to come." : data.so_far ? "And there's more to come." : `Goodbye ${year}. On to ${year + 1}!`}</p></>
            )}
          </div>
          <div className="film-controls">
            <button className="icon-button" aria-label="Back" disabled={at === 0} onClick={() => setAt(at - 1)}><ChevronLeft /></button>
            {at < last
              ? <button className="icon-button" aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={20} /> : <Play size={20} />}</button>
              : <button className="button small" onClick={() => setAt(0)}>Watch again</button>}
            <button className="icon-button" aria-label="Next" disabled={at === last} onClick={() => setAt(at + 1)}><ChevronRight /></button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
