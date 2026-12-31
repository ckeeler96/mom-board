import { useState } from "react";
import { type Settings, useSave } from "./api";
import { NewPlan } from "./Bible";
import { Branch, seasonOf } from "./Garden";
import { BuddyAtCross, BuddyPeeking } from "./Buddy";
import { TabSwitches } from "./tabs";
import { ThemePicker } from "./ThemePicker";
import { ErrorText, Field, Form } from "./ui";

/** The very first visit to a new board. Nothing is saved until the end, and it never comes back. */
export function Welcome({ settings }: { settings: Settings }) {
  const [step, setStep] = useState<"you" | "tabs" | "bible">("you");
  const [name, setName] = useState(settings.display_name);
  const [hidden, setHidden] = useState(settings.hidden);
  const [planning, setPlanning] = useState(false);
  const save = useSave();
  const bible = !hidden.includes("bible");
  const steps = bible ? ["you", "tabs", "bible"] : ["you", "tabs"];
  const go = (next: typeof step) => {
    setStep(next);
    window.scrollTo(0, 0);
  };
  const finish = (page: "home" | "bible") => {
    location.hash = page;
    save.mutate({ method: "PATCH", path: "/settings", body: { display_name: name, hidden, welcome: false } });
  };
  return (
    <main className="center welcome">
      <Branch season={seasonOf(settings.today)} />
      <section className="card" aria-label="Welcome">
        {step !== "bible" && <BuddyPeeking />}
        <p className="muted">Step {steps.indexOf(step) + 1} of {steps.length}</p>
        {step === "you" && (
          <>
            <h1>Welcome to your board</h1>
            <p>Let's make this yours. It takes about a minute, and Settings can change all of it later.</p>
            <Form submit="Next" busy={false} onSubmit={() => go("tabs")}>
              <Field label="What should the board call you?">
                <input required maxLength={200} pattern=".*\S.*" title="A name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <div className="field"><span>Pick a color</span><ThemePicker /></div>
            </Form>
          </>
        )}
        {step === "tabs" && (
          <>
            <h1>What would you like to see?</h1>
            <p>Switch off anything you won't use. It can come back any time.</p>
            <TabSwitches hidden={hidden} without="oura" onChange={setHidden} />
            <ErrorText error={save.error} />
            <div className="form-actions">
              <button className="button" onClick={() => go("you")}>Back</button>
              <button className="button primary" disabled={save.isPending} onClick={() => (bible ? go("bible") : finish("home"))}>{bible ? "Next" : "Open my board"}</button>
            </div>
          </>
        )}
        {step === "bible" && (
          <>
            <BuddyAtCross />
            <h1>Start a Bible plan?</h1>
            <p>Read the whole Bible in a year, about 10 minutes a day, or study one book at a time. You choose the order.</p>
            <button className="button primary" disabled={save.isPending} onClick={() => setPlanning(true)}>Choose a plan</button>
            <ErrorText error={save.error} />
            <div className="form-actions">
              <button className="button" onClick={() => go("tabs")}>Back</button>
              <button className="button" disabled={save.isPending} onClick={() => finish("home")}>Not now, open my board</button>
            </div>
          </>
        )}
      </section>
      {planning && <NewPlan today={settings.today} onClose={() => setPlanning(false)} onCreated={() => finish("bible")} />}
    </main>
  );
}
