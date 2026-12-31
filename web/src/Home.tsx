import { Plus } from "lucide-react";
import { Fragment, lazy, type MouseEvent, Suspense, useEffect, useState } from "react";
import { onIpad, type CalendarItem, type Care, type Day, type Groceries, type Habit, type Plan, type PlannedMeal, type Todo, type TravelMap, useGet } from "./api";
import { ReadingList } from "./Bible";
import { BooksCard } from "./Books";
import { ItemDialog, ItemRow, useItemDialog } from "./Calendar";
import { addDays, covers, dayRange, longDay, shortDay } from "./dates";
import { HabitRow, TodoRow } from "./Daily";
import { petals } from "./petals";
import { Branch, Plant, type Season, seasonOf, spots } from "./Garden";
import { HolidayScene, HolidaySky, holidayPlant } from "./Holiday";
import { mealDetail, openMealsAt, slots } from "./Meals";
import { MayHave, usePlannedCheck } from "./Avoid";
import { Buddy } from "./Buddy";
import { NestArt } from "./Bluebird";
import { OuraLine } from "./Oura";
import { custom } from "./custom";
import { Centerpiece, Flyer, useCelebration } from "./Extras";
import { useTabs } from "./tabs";
import { useHoliday } from "./theme";
import { ErrorText, Few } from "./ui";
import { useFalling, WeatherCard, WeatherGlance } from "./Weather";

const CopyNudge = lazy(() => import("./ipad").then((m) => ({ default: m.CopyNudge })));

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const Cloud = ({ x, y, size }: { x: number; y: number; size: number }) => (
  <path className="cloud" transform={`translate(${x} ${y}) scale(${size})`} d="M4 20a9 9 0 0 1 2-17 14 14 0 0 1 26-1 11 11 0 0 1 17 7 6 6 0 0 1-1 11Z" />
);

/** What's up there can be tapped: the sun or moon, and whatever flies by. By position, since the words lie over them. */
function catchInSky(e: MouseEvent<HTMLElement>) {
  if ((e.target as Element).closest("a, button")) return;
  for (const what of [".flyer", ".orb"]) {
    const box = e.currentTarget.querySelector(what)?.getBoundingClientRect();
    if (box && e.clientX > box.left - 8 && e.clientX < box.right + 8 && e.clientY > box.top - 8 && e.clientY < box.bottom + 8)
      petals(e.currentTarget.querySelector(what)!);
  }
}

const isNight = (now: Date) => now.getHours() < 6 || now.getHours() >= 21;

/** The sun crosses the garden from 6 am to 9 pm; the moon and stars are out the rest of the time. */
function Sky({ now, season, falling: weather }: { now: Date; season: Season; falling?: "rain" | "snow" }) {
  const holiday = useHoliday();
  const falling = weather || (holiday === "christmas" ? "snow" : undefined);
  const hour = now.getHours() + now.getMinutes() / 60;
  const day = (hour - 6) / 15;
  const isDay = !isNight(now);
  const t = isDay ? day : ((hour + 3) % 24) / 9;
  const x = 60 + t * 290;
  const y = 92 - Math.sin(t * Math.PI) * 58;
  return (
    <svg className={isDay ? "sky" : "sky night"} viewBox="0 0 400 150" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <g className="heavens">
      {!(holiday === "easter" && isDay) && <><circle className="glow" cx={x} cy={y} r="30" /><circle className="orb" cx={x} cy={y} r="19" /></>}
      {isDay
        ? <><Cloud x={120} y={26} size={1} /><Cloud x={300} y={52} size={0.75} /></>
        : [[110, 30], [170, 52], [235, 18], [290, 60], [345, 28], [380, 62]].map(([cx, cy]) => (
            <path key={cx} className="star" transform={`translate(${cx} ${cy})`} d="M0-6Q1-1 6 0 1 1 0 6-1 1-6 0-1-1 0-6Z" />
          ))}
      </g>
      {holiday && <HolidaySky holiday={holiday} isDay={isDay} />}
      <path className="hill-back" d="M0 112C60 82 118 88 176 106s128 20 224-18v64H0z" />
      <path className="hill-front" d="M0 130c70-20 132-8 200 2s136 0 200-18v38H0z" />
      {falling && Array.from({ length: 34 }, (_, i) => [(i * 53) % 400, (i * 37) % 128]).map(([x, y]) => falling === "rain"
        ? <path key={x} className="drop" d={`M${x} ${y}l-3 9`} />
        : <circle key={x} className="flake" cx={x} cy={y} r={1.6 + (x % 3) * 0.5} />)}
      {holiday && <HolidayScene holiday={holiday} />}
      {spots.map((spot, i) => (holiday && holidayPlant(holiday, spot, i)) || <Plant key={spot.x} season={season} spot={spot} i={i} />)}
    </svg>
  );
}

export function HomePage({ name, today }: { name: string; today: string }) {
  const on = useTabs();
  const now = useNow();
  const falling = useFalling();
  const todoTab = on("daily") ? "daily" : on("planner") ? "planner" : null; // both show to-dos
  const calendar = useGet<CalendarItem[]>(`/calendar?from=${today}&to=${addDays(today, 14)}`, { enabled: on("calendar") });
  const plans = useGet<Plan[]>("/bible/plans", { enabled: on("bible") });
  const travel = useGet<TravelMap>("/travel/map", { enabled: on("travel") });
  const meals = useGet<PlannedMeal[]>(`/meal-plan?from=${today}&to=${today}`, { enabled: on("meals") });
  const groceries = useGet<Groceries>("/groceries", { enabled: on("meals") });
  const daily = useGet<Day>(`/daily/${today}`, { enabled: on("daily") });
  const todos = useGet<Todo[]>("/todos", { enabled: !!todoTab });
  const care = useGet<Care>(`/care/${today}`, { enabled: on("care") });
  const dialog = useItemDialog();
  const check = usePlannedCheck();

  const season = seasonOf(today);
  const holiday = useHoliday();
  const skyIsBusy = holiday === "christmas" || holiday === "easter" || holiday === "july4" || holiday === "newyear"; // a star, a sunrise, fireworks

  const hour = now.getHours();
  const greeting = hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : "Good evening";
  const items = (calendar.data ?? []).filter((i) => i.type !== "reading" && i.type !== "todo");
  const todays = items.filter((i) => covers(i, today));
  const later = items.filter((i) => !covers(i, today));
  const trip = travel.data?.next_trip;
  const habits = (on("daily") && daily.data?.habits.filter((h) => h.that_day.scheduled)) || [];
  const due = todos.data?.filter((t) => (t.done_on ? t.done_on === today : t.due && t.due <= today)) ?? [];
  const habitsDone = habits.filter((h) => h.that_day.done).length;
  const goals = habits.filter((h) => h.kind === "habit");
  const celebration = useCelebration(today, goals.filter((h) => h.that_day.done).length, goals.length);
  const chapters = plans.data?.flatMap((p) => (p.finished ? [] : p.today.readings)).filter((r) => !r.read_on).length ?? 0;
  const undone = (kind: Habit["kind"]) => habits.filter((h) => h.kind === kind && !h.that_day.done).length;
  const left = [
    { n: todays.length, word: "event", href: "#calendar" },
    { n: chapters, word: "chapter", href: "#bible" },
    { n: undone("habit"), word: "habit", href: "#daily" },
    { n: undone("vitamin"), word: "vitamin", href: "#daily" },
    { n: care.data?.steps.filter((s) => s.scheduled && !s.done).length ?? 0, word: "skin & hair step", href: "#care" },
    { n: due.filter((t) => !t.done_on).length, word: "to-do", href: `#${todoTab}` },
  ].filter((part) => part.n > 0 && on(part.href.slice(1)));
  const counted = [[on("calendar"), calendar.data], [on("bible"), plans.data], [on("daily"), daily.data], [todoTab, todos.data]].filter(([shown]) => shown);
  const ready = counted.length > 0 && counted.every(([, data]) => data);
  const toBuy = groceries.data?.items.filter((i) => !i.checked_at).length;

  return (
    <>
      <section className={`hero ${season}`} onClick={catchInSky}>
        <div>
          <h1>{greeting}, <span className="her-name">{name}</span></h1>
          <p>{longDay(today)}{on("weather") && <WeatherGlance />}</p>
          {ready && (
            <p className="glance">
              {left.length ? left.map(({ n, word, href }, i) => (
                <Fragment key={word}>{i ? " · " : "Today: "}<a href={href}>{n} {word}{n !== 1 && "s"}</a></Fragment>
              )) : "All caught up for today."}
            </p>
          )}
          {on("oura") && on("daily") && <OuraLine day={today} />}
        </div>
        <Sky now={now} season={season} falling={falling} />
        {!skyIsBusy && <Branch season={season} />}
        <Flyer />
        <Centerpiece />
        <Buddy night={isNight(now)} umbrella={!!falling} />
      </section>
      <ErrorText error={calendar.error ?? plans.error ?? travel.error ?? meals.error ?? groceries.error ?? daily.error ?? todos.error} />
      {onIpad && <Suspense><CopyNudge today={today} /></Suspense>}
      {/* Everything about today on one screen: what's on, what to check off, and the world outside. */}
      <div className="pane">
        <div className="stack">
          {on("calendar") && (<section className="card">
            <header className="card-head">
              <h2>Today</h2>
              <button className="button small" onClick={() => dialog.add(today)}><Plus size={16} /> Event</button>
            </header>
            {calendar.data && !todays.length && <p className="muted">Nothing on the calendar today.</p>}
            <Few items={todays} row={(i) => <ItemRow key={key(i)} item={i} onOpen={dialog.open} />} />
            {later.length > 0 && <h3>Coming up</h3>}
            <Few items={later} show={2} row={(i) => <ItemRow key={key(i)} item={i} onOpen={dialog.open} when={shortDay(i.start)} />} />
          </section>)}
          {todoTab && (<section className="card">
            <header className="card-head">
              <h2>To do</h2>
              <a href={`#${todoTab}`}>See all</a>
            </header>
            {todos.data && !due.length && <p className="muted">Nothing due today.</p>}
            <Few items={due} row={(t) => <TodoRow key={t.id} todo={t} today={today} />} />
          </section>)}
          {on("books") && <BooksCard today={today} />}
        </div>
        <div className="stack">
          {on("bible") && plans.data?.map((plan) => (
            <section className="card" key={plan.id}>
              <header className="card-head">
                <h2>{plan.name}</h2>
                <a href="#bible">{plan.percent}%</a>
              </header>
              <ReadingList plan={plan} today={today} />
            </section>
          ))}
          {on("bible") && plans.data?.length === 0 && (
            <section className="card">
              <h2>Bible reading</h2>
              <p className="muted">Read through the Bible in a year, or study one book at a time.</p>
              <a className="button" href="#bible">Choose a plan</a>
            </section>
          )}
          {habits.length > 0 && (
            <section className="card">
              <header className="card-head">
                <h2>Habits</h2>
                <a href="#daily">{habitsDone} of {habits.length}</a>
                <span className="nest" aria-hidden><NestArt eggs={Math.ceil((habitsDone / habits.length) * 4)} hatched={habitsDone === habits.length} /></span>
              </header>
              <Few items={habits} row={(h) => <HabitRow key={h.id} habit={h} day={today} />} />
            </section>
          )}
          {on("meals") && (<section className="card">
            <header className="card-head">
              <h2>Today's meals</h2>
              <a href="#meals" onClick={() => openMealsAt("groceries")}>{toBuy ? `${toBuy} to buy` : "Groceries"}</a>
            </header>
            {meals.data?.length === 0 && (
              <p className="muted">Nothing planned yet. <a href="#meals" onClick={() => openMealsAt("week")}>Plan the week</a></p>
            )}
            <ul className="list">
              {slots.flatMap((s) => (meals.data ?? []).filter((m) => m.slot === s.id).map((m) => (
                <li key={m.id} className="today-meal">
                  <small>{s.name}</small>
                  <span>{m.title}{mealDetail(m) && <small>{mealDetail(m)}</small>}<MayHave foods={check(m)} /></span>
                </li>
              )))}
            </ul>
          </section>)}
        </div>
        <div className="stack outside">
          {on("weather") && <WeatherCard />}
          {custom.homeCard?.()}
          {on("travel") && (<section className="card trip-card">
            {trip ? (
              <>
                <header className="card-head"><h2>{trip.name}</h2><a href="#travel">See the trip</a></header>
                <p className="row"><span className="big">{trip.days_until}</span>
                  <span>{trip.days_until === 1 ? "day" : "days"} to go<small>{dayRange(trip.start_date, trip.end_date)}</small></span></p>
              </>
            ) : (
              <>
                <header className="card-head"><h2>Next trip</h2><a href="#travel">Plan a trip</a></header>
                <p className="muted">Add a trip to start the countdown.</p>
              </>
            )}
          </section>)}
        </div>
      </div>
      {celebration}
      <ItemDialog state={dialog} />
    </>
  );
}

const key = (i: CalendarItem) => `${i.type}${i.id}${i.type === "event" ? i.occurrence : i.start}`;
