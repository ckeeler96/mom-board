import { useEffect, useState } from "react";
import { onIpad, type Reminder, useGet, useSave } from "./api";
import { clock, dayRange, shortDay, toDay } from "./dates";
import { BuddyPeeking } from "./Buddy";
import { ErrorText } from "./ui";

/** Only a page on this Mac (or over https) may use the system's own notifications. */
const canNotify = !onIpad && "Notification" in window && window.isSecureContext;
const SHOWN = "reminders-shown";

/** Mac notifications for this device, once each, even with the board open in two tabs. */
export function notify(key: string, title: string, body: string) {
  if (!canNotify || Notification.permission !== "granted") return;
  let shown: string[] = [];
  try { shown = JSON.parse(localStorage.getItem(SHOWN) ?? "[]"); } catch { /* start over */ }
  if (shown.includes(key)) return;
  localStorage.setItem(SHOWN, JSON.stringify([...shown, key].slice(-60)));
  try {
    const note = new Notification(title, { body, tag: key, icon: `${import.meta.env.BASE_URL}icon.svg` });
    note.onclick = () => { window.focus(); note.close(); };
  } catch { /* some phones refuse these; the pop-up on the board still shows */ }
}

function words(r: Reminder) {
  if (r.kind === "todo") return `To do · ${shortDay(r.start)}, ${clock(r.start)}`;
  const today = r.start.slice(0, 10) === toDay(new Date());
  const time = r.all_day ? dayRange(r.start, r.start) : `${today ? "Today" : shortDay(r.start)} at ${clock(r.start)}`;
  return [time, r.place].filter(Boolean).join(" · ");
}

/** What's due now, over whatever page is open. It stays until it's answered, on every device. */
export function Reminders() {
  const due = useGet<Reminder[]>("/reminders", { refetchInterval: 30_000, refetchIntervalInBackground: true }).data;
  useEffect(() => {
    // A snoozed one that comes back counts as new.
    const keys = due?.map((r) => r.key) ?? [];
    if (due) try {
      const shown: string[] = JSON.parse(localStorage.getItem(SHOWN) ?? "[]");
      localStorage.setItem(SHOWN, JSON.stringify(shown.filter((k) => keys.includes(k) || k.startsWith("focus"))));
    } catch { /* nothing kept */ }
    due?.forEach((r) => notify(r.key, r.title, words(r)));
  }, [due]);
  if (!due?.length) return null;
  return (
    <section className="popups" aria-label="Reminders">
      {/* The rest follow as these are answered. */}
      {due.slice(0, 3).map((r) => <Popup key={r.key} reminder={r} />)}
    </section>
  );
}

function Popup({ reminder: r }: { reminder: Reminder }) {
  const save = useSave();
  const answer = (path: string, body: object) => save.mutate({ method: "POST", path, body });
  const snooze = (minutes: number) => answer("/reminders/snooze", { key: r.key, minutes });
  return (
    <article className="popup" role="alert">
      <BuddyPeeking />
      <strong>{r.title}</strong>
      <span className="muted">{words(r)}</span>
      <div className="row wrap">
        {r.kind === "todo" && <button className="button primary small" disabled={save.isPending} onClick={() => answer(`/todos/${r.id}/done`, { done: true })}>Done</button>}
        <button className={`button small${r.kind === "todo" ? "" : " primary"}`} disabled={save.isPending} onClick={() => answer("/reminders/dismiss", { key: r.key })}>
          {r.kind === "todo" ? "Not now" : "Got it"}
        </button>
        <button className="button small" disabled={save.isPending} aria-label="Remind me again in 10 minutes" onClick={() => snooze(10)}>10 min</button>
        <button className="button small" disabled={save.isPending} aria-label="Remind me again in 1 hour" onClick={() => snooze(60)}>1 hour</button>
      </div>
      <ErrorText error={save.error} />
    </article>
  );
}

export function NotificationSettings() {
  const [state, setState] = useState(canNotify ? Notification.permission : "unavailable");
  return (
    <section className="card">
      <h2>Reminders</h2>
      <p className="muted">
        Events and to-dos can have a reminder. {onIpad ? "It pops up while the board is open on the iPad." : "It pops up on the board, which has to be open in a tab or window."}
      </p>
      {state === "granted" && (
        <>
          <p>Notifications are on for this browser, so reminders show over other apps too.</p>
          <button className="button" onClick={() => notify(`focus test ${Date.now()}`, "It works!", "Reminders will look like this.")}>Send a test</button>
        </>
      )}
      {state === "default" && (
        <>
          <p>To see them over other apps too, let the browser show notifications.</p>
          <button className="button primary" onClick={() => Notification.requestPermission().then(setState)}>Turn on notifications</button>
        </>
      )}
      {state === "denied" && <p>Notifications are blocked for the board. They can be allowed again in the browser's own settings, under Websites or Site settings.</p>}
      {state === "unavailable" && !onIpad && <p>This browser can't show system notifications from the board. They work on the Mac the board runs on.</p>}
    </section>
  );
}
