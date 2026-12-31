import { useEffect, useState } from "react";
import { type OuraDay, type OuraNumbers, type OuraStatus, useGet, useSave } from "./api";
import { addDays, shortDay } from "./dates";
import { Trend } from "./Trend";
import { ErrorText, Field, Form, Ring, Stepper } from "./ui";

const REFRESH = { refetchInterval: 5 * 60_000 }; // the board itself asks Oura about once an hour
const onTheMac = ["localhost", "127.0.0.1"].includes(location.hostname);
const port = Number(location.port) || 80;
const returnAddress = `http://localhost:${port}/oura`;

const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

const shortDuration = (seconds: number) => duration(seconds).replace(" h ", "h ").replace(" min", "m");

/** Only there once Oura is connected, or while there are saved numbers to look back on. */
export function OuraCard({ day, isToday, rings }: { day: string; isToday: boolean; rings?: boolean }) {
  const { data, error } = useGet<OuraDay>(`/oura/days/${day}`, REFRESH);
  if (error) return <ErrorText error={error} />;
  if (!data || (!data.connected && !data.days_saved && !data.problem)) return null;
  const n = data.numbers;
  const scores = [
    { name: "Sleep", score: n?.sleep, detail: n?.asleep_seconds ? `${duration(n.asleep_seconds)} asleep` : "" },
    { name: "Readiness", score: n?.readiness, detail: "" },
    { name: "Activity", score: n?.activity, detail: n?.steps != null ? `${n.steps.toLocaleString()} steps` : "" },
  ];
  return (
    <section className="card">
      <h2>Oura</h2>
      {n ? (
        <dl className={rings ? "oura with-rings" : "oura"}>
          {scores.map((s) => (
            <div key={s.name}>
              <dt>{s.name}</dt>
              <dd className="score">{rings ? <Ring share={(s.score ?? 0) / 100} text={String(s.score ?? "–")} label={`${s.name} ${s.score ?? "not known"}`} /> : s.score ?? "–"}</dd>
              {s.detail && <dd><small>{s.detail}</small></dd>}
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted">
          {isToday && data.connected
            ? "Nothing for today yet. Open the Oura app so the ring syncs, and it shows up here within about an hour."
            : "Nothing from Oura for this day."}
        </p>
      )}
      {data.problem && <p className="muted">{data.problem} <a href="#settings">Settings</a></p>}
    </section>
  );
}

export function OuraLine({ day }: { day: string }) {
  const n = useGet<OuraDay>(`/oura/days/${day}`, REFRESH).data?.numbers;
  const parts = [n?.sleep != null && `Sleep ${n.sleep}`, n?.readiness != null && `Readiness ${n.readiness}`].filter(Boolean);
  return parts.length ? <p className="oura-line"><a href="#daily">{parts.join(" · ")}</a></p> : null;
}

/* ---------- Its own page ---------- */

type Pick = (d: OuraNumbers) => number | null;
const charts: { name: string; pick: Pick; kind: "line" | "bars"; show: (n: number) => string; tick: (n: number) => string; adds?: boolean }[] = [
  { name: "Sleep score", pick: (d) => d.sleep, kind: "line", show: String, tick: String },
  { name: "Time asleep", pick: (d) => d.asleep_seconds && d.asleep_seconds / 3600, kind: "bars", show: (h) => shortDuration(h * 3600), tick: (h) => `${h}h` },
  { name: "Readiness", pick: (d) => d.readiness, kind: "line", show: String, tick: String },
  { name: "Activity", pick: (d) => d.activity, kind: "line", show: String, tick: String, adds: true },
  { name: "Steps", pick: (d) => d.steps, kind: "bars", show: (n) => n.toLocaleString(), tick: (n) => (n ? `${n / 1000}K` : "0"), adds: true },
];

export function OuraPage({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null); // null follows today, past midnight too
  const day = chosen ?? today;
  const [span, setSpan] = useState(30);
  const [pointed, setPointed] = useState<string | null>(null); // the day under the pointer, on every chart at once
  const recent = useGet<OuraNumbers[]>("/oura/days", REFRESH);
  const status = useGet<OuraStatus>("/oura", REFRESH).data;
  const go = (next: string) => setChosen(next >= today ? null : next);
  const whole = (n: number | null) => (n === null ? "–" : Math.round(n).toLocaleString());
  const byDay = new Map(recent.data?.map((d) => [d.day, d]));
  const days = Array.from({ length: span }, (_, i) => addDays(today, i - span + 1));
  if (status && !status.connected && !status.days_saved)
    return (
      <section className="card">
        <h1>Oura</h1>
        <p className="muted">Connect the ring in <a href="#settings">Settings</a> to see sleep, readiness and activity here.</p>
      </section>
    );
  return (
    <>
      <header className="step-head">
        <button className="button small" disabled={day === today} onClick={() => setChosen(null)}>Today</button>
        <Stepper unit="day" lastReached={day === today} onStep={(by) => go(addDays(day, by))}>
          <h1>{day === today ? "Today" : shortDay(day)}</h1>
        </Stepper>
        <div className="tabs" role="group" aria-label="Show on the charts">
          {[7, 30].map((n) => <button key={n} aria-pressed={span === n} onClick={() => setSpan(n)}>{n} days</button>)}
        </div>
      </header>
      <ErrorText error={recent.error} />
      <OuraCard day={day} isToday={day === today} rings />
      {!!recent.data?.length && (
        <>
          <div className="trends">
            {charts.map((c) => (
              <Trend
                key={c.name} name={c.name} kind={c.kind} show={c.show} tick={c.tick}
                points={days.map((d) => { const n = byDay.get(d); return { day: d, value: n ? c.pick(n) : null }; })}
                unfinished={c.adds ? today : undefined}
                picked={day} pointed={pointed} onPoint={setPointed} onPick={go}
              />
            ))}
          </div>
          <details className="card">
            <summary>Every number, last 30 days</summary>
            <table className="recent oura-days">
              <thead>
                <tr><th scope="col">Day</th><th scope="col">Sleep</th><th scope="col">Asleep</th><th scope="col">Ready</th><th scope="col">Active</th><th scope="col">Steps</th></tr>
              </thead>
              <tbody>
                {recent.data.map((d) => (
                  <tr key={d.day} aria-current={d.day === day || undefined}>
                    <th scope="row"><button className="link" onClick={() => { go(d.day); window.scrollTo(0, 0); }}>{shortDay(d.day)}</button></th>
                    <td>{whole(d.sleep)}</td>
                    <td>{d.asleep_seconds ? shortDuration(d.asleep_seconds) : "–"}</td>
                    <td>{whole(d.readiness)}</td>
                    <td>{whole(d.activity)}</td>
                    <td>{whole(d.steps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </>
  );
}

/* ---------- Settings ---------- */

export function OuraSettings() {
  const status = useGet<OuraStatus>("/oura", { refetchInterval: 60_000 });
  const finish = useSave();
  const start = useSave<{ url: string }>(({ url }) => location.assign(url));
  const check = useSave();
  const disconnect = useSave<{ cancelled_at_oura: boolean }>();
  const [cancelled, setCancelled] = useState(false);
  const { mutate: finishSignIn } = finish;

  // Oura sends the browser back to /oura with a one-time code.
  useEffect(() => {
    if (location.pathname !== "/oura") return;
    const back = new URLSearchParams(location.search);
    history.replaceState(null, "", "/#settings");
    const [code, state] = [back.get("code"), back.get("state")];
    if (code && state) finishSignIn({ method: "POST", path: "/oura/finish", body: { code, state } });
    else if (back.has("error")) setCancelled(true);
  }, [finishSignIn]);

  const s = status.data;
  const connect = (app?: { client_id: string; client_secret: string }) => {
    setCancelled(false);
    start.mutate({ method: "POST", path: "/oura/connect", body: { port, app } });
  };
  const leave = (question: string, delete_days: boolean) =>
    window.confirm(question) && disconnect.mutate({ method: "POST", path: "/oura/disconnect", body: { delete_days } });

  return (
    <section className="card" id="oura">
      <h2>Oura ring</h2>
      <ErrorText error={status.error ?? finish.error ?? start.error ?? check.error ?? disconnect.error} />
      {cancelled && <p className="error" role="alert">The sign-in was cancelled at Oura. Nothing was connected.</p>}
      {disconnect.data?.cancelled_at_oura === false && (
        <p className="muted">Disconnected here, but Oura couldn't be told. To be sure, also remove the board's access in your Oura account.</p>
      )}
      {finish.isPending && <p>Connecting and bringing in the last 30 days…</p>}
      {s?.problem && <p className="error" role="alert">{s.problem}</p>}
      {s && !finish.isPending && (s.connected ? (
        <>
          <p>Connected.{s.last_success && ` Last updated ${new Date(s.last_success).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.`}</p>
          <p className="muted">New numbers show up on the Oura tab, Daily and Home after the ring syncs with the Oura app.</p>
          <div className="row wrap">
            <button className="button" disabled={check.isPending} onClick={() => check.mutate({ method: "POST", path: "/oura/check" })}>
              {check.isPending ? "Checking…" : "Check now"}
            </button>
            <button className="button danger" disabled={disconnect.isPending}
              onClick={() => leave("Disconnect Oura? The numbers already on the board stay.", false)}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">
            Shows sleep, readiness, activity and steps on Daily and Home. The board only reads them, and keeps them on this Mac.
            Needs an Oura account with an active membership.
          </p>
          {!onTheMac ? (
            <p>To connect, open the board on the Mac it runs on.</p>
          ) : s.app_saved ? (
            <div className="row wrap">
              <button className="button primary" disabled={start.isPending} onClick={() => connect()}>Sign in at Oura</button>
              <button className="button danger" disabled={disconnect.isPending}
                onClick={() => leave("Forget the Client ID and Client Secret, and start over?", false)}>
                Start over
              </button>
            </div>
          ) : (
            <Setup busy={start.isPending} onConnect={connect} />
          )}
        </>
      ))}
      {s && !s.connected && s.days_saved > 0 && (
        <button className="button danger" disabled={disconnect.isPending}
          onClick={() => leave("Delete all saved Oura numbers from the board? This also clears the connection.", true)}>
          Delete saved Oura numbers
        </button>
      )}
    </section>
  );
}

function Setup({ busy, onConnect }: { busy: boolean; onConnect: (app: { client_id: string; client_secret: string }) => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <details>
      <summary>Set it up</summary>
      <ol className="steps">
        <li>
          Open <a href="https://cloud.ouraring.com/oauth/applications" target="_blank" rel="noreferrer">Oura's application page</a> and
          sign in with your Oura account.
        </li>
        <li>Create a new application. Any name works, such as “My board”.</li>
        <li>
          For the <strong>Redirect URI</strong>, use exactly this:
          <span className="copy">
            <code>{returnAddress}</code>
            <button type="button" className="button small"
              onClick={() => navigator.clipboard.writeText(returnAddress).then(() => setCopied(true), () => setCopied(false))}>
              {copied ? "Copied" : "Copy"}
            </button>
          </span>
        </li>
        <li>If it asks what the application can read, <strong>daily</strong> is all the board needs.</li>
        <li>Save it, then copy the Client ID and Client Secret it gives you into here:</li>
      </ol>
      <Form submit="Continue to Oura" busy={busy} onSubmit={() => onConnect({ client_id: id.trim(), client_secret: secret.trim() })}>
        <Field label="Client ID"><input required autoComplete="off" spellCheck={false} maxLength={200} value={id} onChange={(e) => setId(e.target.value)} /></Field>
        <Field label="Client Secret" hint="Kept on this Mac, and left out of backups.">
          <input required type="password" autoComplete="off" maxLength={200} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      </Form>
    </details>
  );
}
