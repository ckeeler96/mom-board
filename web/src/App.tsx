import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { onIpad, type OuraStatus, type Settings, useGet, useSave } from "./api";
import { BiblePage } from "./Bible";
import { BooksPage } from "./Books";
import { Branch, seasonOf } from "./Garden";
import { BuddyPeeking } from "./Buddy";
import { CalendarPage } from "./Calendar";
import { CarePage } from "./Care";
import { DailyPage } from "./Daily";
import { FocusPill } from "./Focus";
import { GoalsPage } from "./Goals";
import { cameBack, useGoogle } from "./Google";
import { HomePage } from "./Home";
import { MealsPage } from "./Meals";
import { OuraPage } from "./Oura";
import { PlannerPage } from "./Planner";
import { QuickAdd } from "./QuickAdd";
import { Reminders } from "./Reminders";
import { SettingsPage } from "./SettingsPage";
import { pages } from "./tabs";
import { hush } from "./toast";
import { Dialog, ErrorText, Field, Form, Notice } from "./ui";
import { WeatherPage } from "./Weather";
import { Welcome } from "./Welcome";

const TravelPage = lazy(() => import("./Travel"));

/** A phone has no room for every tab, so these sit behind More there. */
const underMore = ["oura", "planner", "goals", "weather", "books", "care", "travel", "settings"];

const pageFromHash = () => {
  if (location.pathname === "/oura" || cameBack) return "settings"; // coming back from a sign-in
  const id = location.hash.slice(1);
  return pages.some((p) => p.id === id) ? id : "home";
};

/** iPads call themselves Macs, but unlike a Mac they have a touch screen. */
const onLaptop = onIpad || navigator.maxTouchPoints === 0;

/** Keep the board on the laptop's time zone, and refresh everything when the date changes. */
function useLaptopClock(settings?: Settings) {
  const client = useQueryClient();
  const { mutate } = useSave();
  const sent = useRef("");
  const today = settings?.today;
  const lastDay = useRef(today);

  useEffect(() => {
    if (!settings || !onLaptop) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone === settings.timezone) sent.current = "";
    else if (zone !== sent.current) {
      sent.current = zone; // once per change, so a zone the server refuses can't loop
      mutate({ method: "PATCH", path: "/settings", body: { timezone: zone } });
    }
  });

  useEffect(() => {
    if (lastDay.current && today && lastDay.current !== today) client.invalidateQueries();
    lastDay.current = today;
  }, [today, client]);
}

export function App() {
  const settings = useGet<Settings>("/settings", { refetchInterval: 60_000 });
  const [asked, setPage] = useState(pageFromHash);
  const [more, setMore] = useState(false);
  useLaptopClock(settings.data);
  useGoogle(!!settings.data);
  const hidden = settings.data?.hidden ?? [];
  const page = hidden.includes(asked) ? "home" : asked; // an old link to a tab that is switched off
  const oura = useGet<OuraStatus>("/oura", { refetchInterval: 5 * 60_000, enabled: !!settings.data && !hidden.includes("oura") }).data;
  // The Oura tab shows up once the ring is connected, and stays while there are numbers to look at.
  const shown = pages.filter((p) => !hidden.includes(p.id) && (p.id !== "oura" || oura?.connected || !!oura?.days_saved));

  useEffect(() => {
    const change = () => {
      setPage(pageFromHash());
      setMore(false);
      hush();
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  if (settings.error?.status === 401) return <Login />;
  if (!settings.data)
    return <main className="center">{settings.error ? <ErrorText error={settings.error} /> : <p>Loading…</p>}</main>;

  if (settings.data.welcome) return <Welcome settings={settings.data} />;

  const { today, display_name } = settings.data;
  return (
    <div className="shell">
      <nav aria-label="Main">
        <p className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="34" height="34" />{display_name}'s board</p>
        <QuickAdd today={today} />
        <FocusPill />
        {shown.map(({ id, name, icon: Icon }) => (
          <a key={id} href={`#${id}`} className={underMore.includes(id) ? "extra" : undefined} aria-current={page === id ? "page" : undefined}>
            <Icon size={20} aria-hidden /> <span>{name}</span>
          </a>
        ))}
        <button className="more" aria-current={underMore.includes(page) ? "page" : undefined} aria-haspopup="dialog" onClick={() => setMore(true)}>
          <Ellipsis size={20} aria-hidden /> <span>More</span>
        </button>
      </nav>
      {more && (
        <Dialog title="More" onClose={() => setMore(false)}>
          <div className="more-links">
            {shown.filter((p) => underMore.includes(p.id)).map(({ id, name, icon: Icon }) => (
              <a key={id} href={`#${id}`} onClick={() => setMore(false)}><Icon size={22} aria-hidden /> {name}</a>
            ))}
          </div>
        </Dialog>
      )}
      <main key={page}>
        {settings.error && <ErrorText error={settings.error} />}
        {page === "home" && <HomePage name={display_name} today={today} />}
        {page === "daily" && <DailyPage today={today} />}
        {page === "oura" && <OuraPage today={today} />}
        {page === "calendar" && <CalendarPage today={today} />}
        {page === "planner" && <PlannerPage today={today} />}
        {page === "goals" && <GoalsPage today={today} />}
        {page === "weather" && <WeatherPage />}
        {page === "books" && <BooksPage today={today} />}
        {page === "care" && <CarePage today={today} />}
        {page === "bible" && <BiblePage today={today} />}
        {page === "meals" && <MealsPage today={today} />}
        {page === "travel" && (
          <Suspense fallback={<p>Loading the globe…</p>}><TravelPage today={today} /></Suspense>
        )}
        {page === "settings" && <SettingsPage settings={settings.data} />}
      </main>
      <Reminders />
      <Notice />
    </div>
  );
}

function Login() {
  const [password, setPassword] = useState("");
  const save = useSave();
  return (
    <main className="center">
      <Branch season={seasonOf(new Date().toLocaleDateString("en-CA"))} />
      <section className="card login">
        <BuddyPeeking />
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="56" height="56" />
        <h1>Welcome back</h1>
        <Form
          submit="Log in"
          busy={save.isPending}
          error={save.error}
          onSubmit={() => save.mutate({ method: "POST", path: "/login", body: { password } })}
        >
          <Field label="Password">
            <input
              type="password" autoComplete="current-password" autoFocus required
              value={password} onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </Form>
      </section>
    </main>
  );
}
