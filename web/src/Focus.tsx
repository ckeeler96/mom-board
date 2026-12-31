import { Pause, Play, Timer, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type Focus, useGet, useSave } from "./api";
import { toDay } from "./dates";
import { notify } from "./Reminders";
import { Celebration, still } from "./Extras";
import { say } from "./toast";
import { ErrorText, Field, Ring } from "./ui";

/**
 * The timer lives in this browser and goes by the clock, so it keeps counting on every page, through
 * a reload, and with the lid closed. Finished time is saved with the board.
 */
type Running = { key: string; title: string; minutes: number; endsAt: number | null; left: number }; // left: ms, while paused
type Finished = { key: string; day: string; minutes: number; title: string };
type State = { running: Running | null; unsaved: Finished[] };

const KEY = "focus-timer";
const read = (): State => {
  try { return { running: null, unsaved: [], ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { running: null, unsaved: [] }; }
};
let state = read();
const listeners = new Set<() => void>();
const tellAll = () => listeners.forEach((tell) => tell());
function change(next: Partial<State>) {
  state = { ...read(), ...next };
  localStorage.setItem(KEY, JSON.stringify(state));
  tellAll();
}
// Another tab of the board changed it.
window.addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  state = read();
  tellAll();
});
const useTimer = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => void listeners.delete(tell); }, () => state);

const leftOf = (r: Running) => (r.endsAt === null ? r.left : Math.max(0, r.endsAt - Date.now()));
const show = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const start = (minutes: number, title: string) =>
  change({ running: { key: newKey(), title, minutes, endsAt: Date.now() + minutes * 60_000, left: 0 } });

/** Ends the timer and keeps the whole minutes that were done. */
function finish(r: Running, at: number) {
  if (read().running?.key !== r.key) return 0; // another tab was first
  const minutes = Math.floor((r.minutes * 60_000 - leftOf(r)) / 60_000);
  change({ running: null, unsaved: minutes ? [...read().unsaved, { key: r.key, day: toDay(new Date(at)), minutes, title: r.title }] : read().unsaved });
  return minutes;
}

function useTicking(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [on]);
}

/** Beside the menu on every page while the timer runs. It also does the timer's upkeep. */
export function FocusPill() {
  const { running, unsaved } = useTimer();
  const [celebrating, setCelebrating] = useState(false);
  const { mutate, isPending } = useSave();
  useTicking(!!running?.endsAt);
  const over = !!running?.endsAt && running.endsAt <= Date.now();

  useEffect(() => {
    if (!over || !running) return;
    const recent = Date.now() - running.endsAt! < 60_000;
    const minutes = finish(running, running.endsAt!);
    if (!minutes) return;
    const words = `${minutes} minutes of focus${running.title ? ` on ${running.title}` : ""}. Well done!`;
    say(words);
    notify(`focus ${running.key}`, "Focus time is up", words);
    if (recent && !still()) setCelebrating(true);
  }, [over, running]);

  // Saved until the board has it, even if the board was off when the time was up.
  const next = unsaved[0];
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!next || isPending) return;
    mutate({ method: "POST", path: "/focus", body: next }, {
      onSuccess: () => change({ unsaved: read().unsaved.filter((f) => f.key !== next.key) }),
      onError: () => setTimeout(() => setRetry((n) => n + 1), 20_000),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next?.key, retry]);

  const time = running && show(leftOf(running));
  useEffect(() => {
    const name = document.title.replace(/^.* · /, "");
    document.title = time ? `${time} · ${name}` : name;
  }, [time]);
  return (
    <>
      {running && (
        <a href="#daily" className="focus-pill" aria-label={`Focus timer, ${running.endsAt ? "running" : "paused"}`}>
          {running.endsAt ? <Timer size={17} aria-hidden /> : <Pause size={17} aria-hidden />} {time}
        </a>
      )}
      {celebrating && <Celebration onGone={() => setCelebrating(false)} />}
    </>
  );
}

export function FocusCard({ day, isToday }: { day: string; isToday: boolean }) {
  const { running } = useTimer();
  const [title, setTitle] = useState("");
  const { data, error } = useGet<Focus>(`/focus/${day}`);
  const remove = useSave();
  useTicking(!!running?.endsAt);
  if (!isToday && !data?.sessions.length) return null;
  const left = running ? leftOf(running) : 0;
  return (
    <section className="card">
      <header className="card-head">
        <h2>Focus</h2>
        {!!data?.minutes && <span className="muted">{data.minutes} min {isToday ? "today" : "that day"}</span>}
      </header>
      {isToday && running && (
        <div className="focus-now">
          <Ring share={left / (running.minutes * 60_000)} text={show(left)} label={`${Math.ceil(left / 60_000)} minutes left`} />
          <div>
            <strong>{running.title || "Focus time"}</strong>
            <span className="muted">{running.endsAt ? "Time left" : "Paused"}</span>
            <div className="row wrap">
              {running.endsAt
                ? <button className="button small" onClick={() => change({ running: { ...running, endsAt: null, left: leftOf(running) } })}><Pause size={15} aria-hidden /> Pause</button>
                : <button className="button primary small" onClick={() => change({ running: { ...running, endsAt: Date.now() + running.left } })}><Play size={15} aria-hidden /> Resume</button>}
              <button className="button small" onClick={() => {
                const minutes = finish(running, Date.now());
                say(minutes ? `Stopped. ${minutes} min of focus saved.` : "Timer stopped");
              }}>Stop</button>
            </div>
          </div>
        </div>
      )}
      {isToday && !running && (
        <>
          <Field label="What are you working on? (optional)">
            <input maxLength={200} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="row wrap" role="group" aria-label="Start a timer">
            <Timer size={18} aria-hidden />
            {[15, 25, 50].map((minutes) => (
              <button key={minutes} className="button" aria-label={`Focus for ${minutes} minutes`} onClick={() => { start(minutes, title.trim()); setTitle(""); }}>{minutes} min</button>
            ))}
          </div>
        </>
      )}
      <ErrorText error={error ?? remove.error} />
      {!!data?.sessions.length && (
        <ul className="focus-list">
          {data.sessions.map((s) => (
            <li key={s.id}>
              <span>{s.title || "Focus time"} <small>{s.minutes} min</small></span>
              <button className="icon-button" aria-label={`Delete ${s.title || "focus time"}, ${s.minutes} minutes`} disabled={remove.isPending}
                onClick={() => remove.mutate({ method: "DELETE", path: `/focus/${s.id}` })}><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
