import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type GoogleStatus, onIpad, useGet, useSave } from "./api";
import { format } from "./dates";
import { Check, ErrorText, Field, Form } from "./ui";

/* Google Calendar, in the iPad app. The conversation with Google is in api/app/google.py. */

type Back = { code: string; state: string } | { error: string };
const HERE = new URL("./", location.href.split(/[?#]/)[0]).href; // where Google sends her back to
const SIGNING_IN = "google-sign-in";

/** Google sends the browser back to the board with a one-time code. Read once, and taken out of the address. */
export let cameBack: Back | null = (() => {
  if (!onIpad) return null;
  const q = new URLSearchParams(location.search);
  const [code, state, error] = [q.get("code"), q.get("state"), q.get("error")];
  if (!state || !(code || error)) return null;
  history.replaceState(null, "", `${location.pathname}#settings`);
  return code ? { code, state } : { error: error! };
})();
/** False when Google came back somewhere that keeps its own storage, such as Safari instead of the Home Screen app. */
export const signingInHere = (() => {
  try { return !cameBack || "error" in cameBack || localStorage.getItem(SIGNING_IN) === cameBack.state; } catch { return false; }
})();

/** Bring in what's new when the board opens, when she comes back to it, and now and then in between. */
export function useGoogle(ready: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!onIpad || !ready) return;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      api<{ changed: boolean }>("POST", "/google/check", {}).then(({ changed }) => { if (changed) client.invalidateQueries(); }, () => {});
    };
    check();
    const timer = setInterval(check, 5 * 60_000);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [ready, client]);
}

/** On the calendar, only when she has to do something about it. */
export function GoogleTrouble() {
  const s = useGet<GoogleStatus>("/google").data;
  if (!s?.problem || s.connected) return null;
  return <p className="error" role="alert">Google Calendar needs you to sign in again, so its events may be out of date. <a href="#settings">Go to Settings</a></p>;
}

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="button small" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>
      {copied ? "Copied" : label}
    </button>
  );
}

/** Shown where the sign-in ended up, when that isn't the board itself. */
export function ReturnCode() {
  const code = cameBack && "code" in cameBack ? `${cameBack.state} ${cameBack.code}` : "";
  return (
    <>
      <h1>One more step</h1>
      <p>Google said yes. Copy this code, open the board from its bluebird icon, and paste it under Google Calendar in Settings.</p>
      <p><Copy text={code} label="Copy the code" /></p>
      <p className="muted sign-in-code">{code}</p>
    </>
  );
}

export function GoogleSettings() {
  const status = useGet<GoogleStatus>("/google", { refetchInterval: 60_000 });
  const check = useSave();
  const finish = useSave(() => check.mutate({ method: "POST", path: "/google/check", body: { now: true } }));
  const start = useSave<{ url: string; state: string }>();
  const show = useSave(undefined, "google-calendars");
  const disconnect = useSave<{ cancelled_at_google: boolean }>();
  const [cancelled, setCancelled] = useState(false);
  const [code, setCode] = useState("");
  const [partial, setPartial] = useState(false);
  const { mutate: finishSignIn } = finish;

  useEffect(() => {
    const back = cameBack;
    cameBack = null;
    if (!back) return;
    if ("error" in back) setCancelled(true);
    else finishSignIn({ method: "POST", path: "/google/finish", body: back });
  }, [finishSignIn]);

  const s = status.data;
  const signIn = (app?: { client_id: string; client_secret: string }) => {
    setCancelled(false);
    start.mutate({ method: "POST", path: "/google/connect", body: { redirect: HERE, app } }, {
      onSuccess: ({ url, state }) => { localStorage.setItem(SIGNING_IN, state); if (!app) location.assign(url); },
    });
  };
  const leave = (question: string, forget_app: boolean) =>
    window.confirm(question) && disconnect.mutate({ method: "POST", path: "/google/disconnect", body: { forget_app } });
  const paste = () => {
    const [state, given] = code.trim().split(/\s+/);
    setPartial(!given);
    if (!given) return;
    finishSignIn({ method: "POST", path: "/google/finish", body: { state, code: given } }, { onSuccess: () => setCode("") });
  };
  const busy = finish.isPending || check.isPending;

  return (
    <section className="card" id="google">
      <h2>Google Calendar</h2>
      <ErrorText error={status.error ?? finish.error ?? start.error ?? check.error ?? show.error ?? disconnect.error} />
      {cancelled && <p className="error" role="alert">The sign-in was cancelled at Google. Nothing was connected.</p>}
      {disconnect.data?.cancelled_at_google === false && (
        <p className="muted">Disconnected here, but Google couldn't be told. To be sure, also remove the board's access in your Google account.</p>
      )}
      {s?.problem && !busy && <p className="error" role="alert">{s.problem}</p>}
      {busy && <p role="status">Bringing in your calendar…</p>}
      {s?.connected && (
        <>
          {s.last_success && <p>Connected. Last updated {new Date(s.last_success).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.</p>}
          {s.calendars.length > 0 && (
            <>
              <p className="muted">Choose which calendars to show:</p>
              <ul className="list google-calendars">
                {s.calendars.map((c) => (
                  <li key={c.id}>
                    <label className="row">
                      <Check label={c.name} checked={c.shown} disabled={show.isPending}
                        onChange={() => show.mutate({ method: "PUT", path: "/google/calendars", body: { id: c.id, shown: !c.shown } })} />
                      <i className="dot" style={{ background: c.color ?? undefined }} aria-hidden /> <span>{c.name}{!c.editable && <small className="muted"> · to look at only</small>}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="muted">
                Events from {format(s.first, { month: "long", year: "numeric" })} to {format(s.last, { month: "long", year: "numeric" })} are
                on the board, also without internet. Changing one here changes it in Google Calendar. Events you keep on this board only are never sent.
              </p>
            </>
          )}
          <div className="row wrap">
            <button className="button" disabled={busy} onClick={() => check.mutate({ method: "POST", path: "/google/check", body: { now: true } })}>Check now</button>
            <button className="button danger" disabled={busy || disconnect.isPending}
              onClick={() => leave("Disconnect Google Calendar? Its events leave the board, and stay at Google.", false)}>
              Disconnect
            </button>
          </div>
        </>
      )}
      {s && !s.connected && (
        <>
          <p className="muted">Shows your Google events on the board, and lets you add and change them here.</p>
          {s.app_saved ? (
            <>
              <div className="row wrap">
                <button className="button primary" disabled={start.isPending || busy} onClick={() => signIn()}>Sign in with Google</button>
                <button className="button danger" disabled={disconnect.isPending}
                  onClick={() => leave("Forget the Client ID and Client secret, and start over?", true)}>
                  Start over
                </button>
              </div>
              <details>
                <summary>If Google won't let you sign in from here</summary>
                <ol className="steps">
                  <li>
                    {start.data
                      ? <span className="row wrap">Copy the sign-in link: <Copy text={start.data.url} label="Copy the link" /></span>
                      : <span className="row wrap">Get a sign-in link: <button className="button small" disabled={start.isPending} onClick={() =>
                          start.mutate({ method: "POST", path: "/google/connect", body: { redirect: HERE } })}>Get the link</button></span>}
                  </li>
                  <li>Open Safari, paste it in the address bar and sign in. Then copy the code it shows you.</li>
                  <li>Come back here and paste the code:</li>
                </ol>
                <Form submit="Finish signing in" busy={busy} onSubmit={paste}>
                  <Field label="Code from Safari"><input required autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                  {partial && <p className="error" role="alert">That isn't the whole code. Copy it again in Safari with the button there.</p>}
                </Form>
              </details>
            </>
          ) : <Setup busy={start.isPending} onSave={signIn} />}
        </>
      )}
    </section>
  );
}

function Setup({ busy, onSave }: { busy: boolean; onSave: (app: { client_id: string; client_secret: string }) => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  return (
    <details>
      <summary>Set it up (only once)</summary>
      <p>Google only talks to apps that are registered with it, so the board needs its own free registration. No payment card is needed.</p>
      <ol className="steps">
        <li>Open <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a>, sign in with the Google account that has the calendar, and create a project. Any name works, such as “My board”.</li>
        <li>In that project, open <a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noreferrer">Google Calendar API</a> and choose <strong>Enable</strong>.</li>
        <li>Open <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a> and choose <strong>Get started</strong>. Use any app name, your own email, and <strong>External</strong> for the audience (or <strong>Personal</strong>, if Google offers it).</li>
        <li>Under <strong>Audience</strong>, choose <strong>Publish app</strong>, if it's there. Left on “Testing”, Google signs the board out every 7 days.</li>
        <li>
          Under <strong>Clients</strong>, create a client of the type <strong>Web application</strong>. Under <strong>Authorized redirect URIs</strong>, add exactly this:
          <span className="copy"><code>{HERE}</code><Copy text={HERE} /></span>
        </li>
        <li>Copy the Client ID and Client secret it gives you into here. Copy the secret right away, as Google may not show it again:</li>
      </ol>
      <Form submit="Save" busy={busy} onSubmit={() => onSave({ client_id: id.trim(), client_secret: secret.trim() })}>
        <Field label="Client ID"><input required autoComplete="off" spellCheck={false} maxLength={300} value={id} onChange={(e) => setId(e.target.value)} /></Field>
        <Field label="Client secret" hint="Kept on this iPad, and left out of copies.">
          <input required type="password" autoComplete="off" maxLength={300} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      </Form>
      <p className="muted">
        The first time you sign in, Google may say it hasn't verified the app. That's because it's your own: choose <strong>Advanced</strong>, then continue,
        and tick every box about the calendar.
      </p>
    </details>
  );
}
