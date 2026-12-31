import { lazy, Suspense, useState } from "react";
import { onIpad, type Settings, useSave } from "./api";
import { BuddyOverEdge } from "./Buddy";
import { GoogleSettings } from "./Google";
import { OuraSettings } from "./Oura";
import { NotificationSettings } from "./Reminders";
import { TabSwitches } from "./tabs";
import { ThemePicker } from "./ThemePicker";
import { ErrorText, Field, Form } from "./ui";

const Copies = lazy(() => import("./ipad").then((m) => ({ default: m.Copies })));

export function SettingsPage({ settings }: { settings: Settings }) {
  const [name, setName] = useState(settings.display_name);
  const save = useSave();
  const logout = useSave();
  // Shown at once; saved one after another, so quick taps all count.
  const [flipped, setFlipped] = useState<string[] | null>(null);
  const tabs = useSave(undefined, "tabs");
  const flip = (hidden: string[]) => {
    setFlipped(hidden);
    tabs.mutate({ method: "PATCH", path: "/settings", body: { hidden } }, { onSettled: () => setFlipped(null) }); // only runs for the newest
  };
  return (
    <>
      <header className="page-head"><h1>Settings</h1></header>
      <div className="narrow stack">
        <section className="card peeked">
          <BuddyOverEdge />
          <h2>Name</h2>
          <Form
            submit={save.isSuccess && name === settings.display_name ? "Saved" : "Save"}
            busy={save.isPending}
            error={save.error}
            onSubmit={() => save.mutate({ method: "PATCH", path: "/settings", body: { display_name: name } })}
          >
            <Field label="Shown in the greeting">
              <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </Form>
        </section>
        <section className="card">
          <h2>Look</h2>
          {!onIpad && <p className="muted">Each device remembers its own.</p>}
          <ThemePicker all />
        </section>
        <section className="card">
          <h2>Tabs</h2>
          <p className="muted">Switch off what you don't use. Everything in it is kept for when you switch it back on.</p>
          <TabSwitches hidden={flipped ?? settings.hidden} onChange={flip} />
          <ErrorText error={tabs.error} />
        </section>
        <NotificationSettings />
        {onIpad ? <GoogleSettings /> : <OuraSettings />}
        <section className="card">
          <h2>Time zone</h2>
          <p>{settings.timezone.replaceAll("_", " ")}</p>
          <p className="muted">{onIpad ? "Follows the iPad." : "Follows the laptop whenever the board is open on it."}</p>
        </section>
        {onIpad ? <Suspense><Copies /></Suspense> : <section className="card">
          <h2>Backup</h2>
          <p className="muted">Saves everything on the board to one file. Keep a copy somewhere safe.</p>
          <a className="button" href="/api/backup" download>Download backup</a>
        </section>}
        {!onIpad && <button
          className="button"
          disabled={logout.isPending}
          onClick={() => logout.mutate({ method: "POST", path: "/logout" })}
        >
          Log out
        </button>}
      </div>
    </>
  );
}
