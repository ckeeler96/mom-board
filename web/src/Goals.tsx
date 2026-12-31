import { ChevronLeft, ChevronRight, Flame, ImagePlus, Pencil, Plus, X } from "lucide-react";
import { type ChangeEvent, useState } from "react";
import { type Challenge, type Goal, type GoalArea, type VisionBoard, useGet, useSave } from "./api";
import { addDays, format, longDay, shortDay } from "./dates";
import { Buddy } from "./Buddy";
import { DateChoice } from "./Planner";
import { Celebration, still, useCelebration } from "./Extras";
import { Check, DeleteButton, Dialog, ErrorText, Field, Form, Ring } from "./ui";

type View = "goals" | "challenges" | "boards";
const VIEWS: { id: View; name: string }[] = [{ id: "goals", name: "Goals" }, { id: "challenges", name: "Challenges" }, { id: "boards", name: "Vision boards" }];
const AREAS: { value: GoalArea; name: string }[] = [
  { value: "faith", name: "Faith" }, { value: "health", name: "Health" }, { value: "people", name: "People" }, { value: "home", name: "Home" },
  { value: "work", name: "Work" }, { value: "learning", name: "Learning" }, { value: "fun", name: "Fun" },
];
const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function GoalsPage({ today }: { today: string }) {
  const [view, setView] = useState<View>("goals");
  return (
    <>
      <header className="page-head">
        <h1>Goals</h1>
        <Buddy className="head-buddy" />
        <div className="tabs">{VIEWS.map((v) => <button key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}>{v.name}</button>)}</div>
      </header>
      {view === "goals" && <Goals today={today} />}
      {view === "challenges" && <Challenges today={today} />}
      {view === "boards" && <Boards />}
    </>
  );
}

/* ---------- Pictures ---------- */

/** Smaller, and always a JPEG, so the board stays quick. The picture only goes to the board's own server. */
async function shrink(file: File) {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error(`“${file.name}” can't be opened as a picture.`);
  const scale = Math.min(1, 1400 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#fff"; // a see-through picture would turn black otherwise
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL("image/jpeg", 0.82).split(",")[1];
}

function PictureButton(props: { label: string; many?: boolean; busy: boolean; onPick: (images: string[]) => void }) {
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState(false);
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = ""; // so the same picture can be chosen again
    setProblem("");
    setWorking(true);
    const images: string[] = [];
    for (const file of files) await shrink(file).then((i) => images.push(i), (error: Error) => setProblem(error.message));
    setWorking(false);
    if (images.length) props.onPick(images);
  };
  return (
    <>
      <label className="button small picture-button">
        <ImagePlus size={16} aria-hidden /> {working || props.busy ? "Adding…" : props.label}
        <input type="file" accept="image/*" multiple={props.many} disabled={working || props.busy} onChange={pick} />
      </label>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}

/* ---------- Goals ---------- */

function Goals({ today }: { today: string }) {
  const { data, error } = useGet<Goal[]>("/goals");
  const [form, setForm] = useState<Goal | "new" | null>(null);
  const open = data?.filter((g) => !g.done_on) ?? [];
  const done = data?.filter((g) => g.done_on) ?? [];
  const [celebrating, setCelebrating] = useState(false);
  const add = <button className="button primary" onClick={() => setForm("new")}><Plus size={18} /> Goal</button>;
  return (
    <>
      <ErrorText error={error} />
      {data?.length === 0
        ? <section className="card empty"><h2>What would you love to do?</h2><p>Give a goal a photo, a few steps or a number to reach, and watch it fill up.</p>{add}</section>
        : <div>{add}</div>}
      <div className="goal-grid">{open.map((g) => <GoalCard key={g.id} goal={g} today={today} onEdit={() => setForm(g)} onReached={() => setCelebrating(!still())} />)}</div>
      {done.length > 0 && <><h2>Reached</h2><div className="goal-grid">{done.map((g) => <GoalCard key={g.id} goal={g} today={today} onEdit={() => setForm(g)} />)}</div></>}
      {form && <GoalForm goal={form === "new" ? undefined : form} today={today} onClose={() => setForm(null)} />}
      {celebrating && <Celebration onGone={() => setCelebrating(false)} />}
    </>
  );
}

function GoalCard({ goal, today, onEdit, onReached }: { goal: Goal; today: string; onEdit: () => void; onReached?: () => void }) {
  const [step, setStep] = useState("");
  const [amount, setAmount] = useState("");
  const save = useSave();
  const add = useSave(() => setStep(""));
  const count = useSave(() => setAmount(""));
  const picture = useSave();
  const post = (path: string, body: unknown) => save.mutate({ method: "POST", path, body });
  const late = !goal.done_on && goal.due && goal.due < today;
  return (
    <section className="card goal" aria-label={goal.title}>
      {goal.photo && <img className="goal-photo" src={`/api/goals/${goal.id}/photo?v=${goal.photo}`} alt="" />}
      <header className="card-head">
        {goal.share !== null && <Ring heart share={goal.share} text={`${Math.floor(goal.share * 100)}%`} label={`${Math.floor(goal.share * 100)}% there`} />}
        <div className="grow">
          <h2>{goal.title}</h2>
          <p className="muted">{[AREAS.find((a) => a.value === goal.area)?.name, goal.done_on ? `Reached ${shortDay(goal.done_on)}` : goal.due && `${late ? "Was for" : "By"} ${format(goal.due, { month: "short", day: "numeric", year: "numeric" })}`].filter(Boolean).join(" · ")}</p>
        </div>
        <button className="icon-button" aria-label={`Change ${goal.title}`} onClick={onEdit}><Pencil size={16} /></button>
      </header>
      {goal.why && <p className="notes-text">{goal.why}</p>}
      {goal.target && (
        <>
          <p><strong>{number(goal.current)}</strong> of {number(goal.target)} {goal.unit}</p>
          {!goal.done_on && (
            <form className="add-todo" onSubmit={(e) => { e.preventDefault(); count.mutate({ method: "POST", path: `/goals/${goal.id}/progress`, body: { current: Math.max(0, goal.current + Number(amount)) } }); }}>
              <input type="number" step="any" required aria-label={`Add to ${goal.title}`} placeholder={`Add ${goal.unit || "some"}`} value={amount} onChange={(e) => setAmount(e.target.value)} />
              <button className="button primary" aria-label="Add to the total" disabled={count.isPending}><Plus size={18} /></button>
            </form>
          )}
        </>
      )}
      {goal.steps.length > 0 && (
        <ul className="list">
          {goal.steps.map((s) => (
            <li key={s.id} className="goal-step">
              <label><Check label={s.title} checked={s.done} disabled={save.isPending} onChange={() => post(`/goal-steps/${s.id}/done`, { done: !s.done })} /><span className={s.done ? "done" : ""}>{s.title}</span></label>
              <button className="icon-button" aria-label={`Remove ${s.title}`} onClick={() => save.mutate({ method: "DELETE", path: `/goal-steps/${s.id}` })}><X size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      {!goal.done_on && (
        <form className="add-todo" onSubmit={(e) => { e.preventDefault(); add.mutate({ method: "POST", path: `/goals/${goal.id}/steps`, body: { title: step } }); }}>
          <input required maxLength={200} aria-label={`New step for ${goal.title}`} placeholder="Add a step" autoComplete="off" value={step} onChange={(e) => setStep(e.target.value)} />
          <button className="button primary" aria-label="Add step" disabled={add.isPending}><Plus size={18} /></button>
        </form>
      )}
      <ErrorText error={save.error ?? add.error ?? count.error ?? picture.error} />
      <div className="row wrap">
        <button className={`button small${goal.share === 1 && !goal.done_on ? " primary" : ""}`} disabled={save.isPending} onClick={() => { post(`/goals/${goal.id}/done`, { done: !goal.done_on }); onReached?.(); }}>{goal.done_on ? "Not reached yet" : "I did it!"}</button>
        <PictureButton label={goal.photo ? "New photo" : "Photo"} busy={picture.isPending} onPick={([image]) => picture.mutate({ method: "PUT", path: `/goals/${goal.id}/photo`, body: { image } })} />
        {goal.photo && <button className="button small" disabled={picture.isPending} onClick={() => picture.mutate({ method: "DELETE", path: `/goals/${goal.id}/photo` })}>Remove photo</button>}
      </div>
    </section>
  );
}

function GoalForm({ goal, today, onClose }: { goal?: Goal; today: string; onClose: () => void }) {
  const [form, setForm] = useState({ title: goal?.title ?? "", area: goal?.area ?? ("fun" as GoalArea), why: goal?.why ?? "", due: goal?.due ?? "", unit: goal?.unit ?? "" });
  const [dated, setDated] = useState(!!goal?.due);
  const [counted, setCounted] = useState(!!goal?.target);
  const [target, setTarget] = useState(goal?.target?.toString() ?? "");
  const [current, setCurrent] = useState(goal?.current.toString() ?? "0");
  const save = useSave(onClose);
  const path = goal ? `/goals/${goal.id}` : "/goals";
  const body = { ...form, due: (dated && form.due) || null, target: counted && target ? Number(target) : null, current: Number(current) || 0 };
  return (
    <Dialog title={goal ? "Change goal" : "New goal"} onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error} onSubmit={() => save.mutate({ method: goal ? "PUT" : "POST", path, body })}
        extra={goal && <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}>
        <Field label="Goal"><input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <fieldset><legend>Part of life</legend><div className="bubbles">{AREAS.map((a) => <button key={a.value} type="button" className="bubble" aria-pressed={form.area === a.value} onClick={() => setForm({ ...form, area: a.value })}>{a.name}</button>)}</div></fieldset>
        <fieldset>
          <legend>How will you see progress?</legend>
          <div className="bubbles">
            <button type="button" className="bubble" aria-pressed={!counted} onClick={() => setCounted(false)}>With steps</button>
            <button type="button" className="bubble" aria-pressed={counted} onClick={() => setCounted(true)}>With a number</button>
          </div>
        </fieldset>
        {counted && (
          <div className="pair">
            <Field label="Number to reach"><input type="number" required min="0.01" step="any" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
            <Field label="Of what?"><input maxLength={30} placeholder="miles, dollars, days…" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
            {goal && <Field label="So far"><input type="number" required min="0" step="any" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>}
          </div>
        )}
        <DateChoice label="Reach it by" on={dated} value={form.due} fallback={`${today.slice(0, 4)}-12-31` > addDays(today, 30) ? `${today.slice(0, 4)}-12-31` : `${Number(today.slice(0, 4)) + 1}-12-31`} onChange={(on, due) => { setDated(on); setForm({ ...form, due }); }} />
        <Field label="Why it matters"><textarea rows={3} value={form.why} onChange={(e) => setForm({ ...form, why: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

/* ---------- Challenges ---------- */

const IDEAS = [
  { name: "30 days of reading", days: 30, tasks: ["Read for 20 minutes"] },
  { name: "30 days of prayer", days: 30, tasks: ["Pray", "Write down one thing you're thankful for"] },
  { name: "75 Hard", days: 75, tasks: ["Follow your eating plan", "First 45-minute workout", "Second 45-minute workout, outside", "Drink a gallon of water", "Read 10 pages", "Take a progress photo"] },
];

function Challenges({ today }: { today: string }) {
  const { data, error } = useGet<Challenge[]>("/challenges");
  const [form, setForm] = useState<{ name: string; days: number; tasks: string[] } | null>(null);
  const blank = { name: "", days: 30, tasks: [""] };
  return (
    <>
      <ErrorText error={error} />
      <section className="card">
        <h2>{data?.length ? "Start another" : "Up for a challenge?"}</h2>
        <p className="muted">Do the same few things every day for a set number of days.</p>
        <div className="bubbles">
          {IDEAS.map((i) => <button key={i.name} className="bubble" onClick={() => setForm(i)}>{i.name}</button>)}
          <button className="bubble" onClick={() => setForm(blank)}>Make your own</button>
        </div>
      </section>
      {data?.map((c) => <ChallengeCard key={c.id} challenge={c} today={today} />)}
      {form && <ChallengeForm start={form} today={today} onClose={() => setForm(null)} />}
    </>
  );
}

function ChallengeCard({ challenge: c, today }: { challenge: Challenge; today: string }) {
  const [chosen, setChosen] = useState<string | null>(null); // a day other than today, to fill in later
  const save = useSave();
  const last = addDays(c.start, c.days - 1);
  const day = chosen ?? (today > last ? last : today);
  const entry = c.log.find((d) => d.day === day);
  const celebration = useCelebration(`challenge ${c.id}`, c.done, c.days);
  const path = `/challenges/${c.id}`;
  return (
    <section className="card" aria-label={c.name}>
      <header className="card-head">
        <Ring heart share={c.done / c.days} text={`${c.done}/${c.days}`} label={`${c.done} of ${c.days} days`} />
        <div className="grow">
          <h2>{c.name}</h2>
          <p className="muted">{c.finished ? "Finished. You did it!" : c.start > today ? `Starts ${shortDay(c.start)}` : c.over ? `Ended ${shortDay(last)}` : `Ends ${shortDay(last)}`}</p>
        </div>
        <div className="streak"><Flame aria-hidden /> <strong>{c.streak}</strong><span>day streak</span></div>
      </header>
      {entry && day <= today && (
        <fieldset>
          <legend>{day === today ? "Today" : longDay(day)}, day {c.log.indexOf(entry) + 1}</legend>
          <ul className="list">
            {c.tasks.map((t) => {
              const on = entry.ticked.includes(t.id);
              return <li key={t.id} className="goal-step"><label><Check label={t.name} checked={on} disabled={save.isPending} onChange={() => save.mutate({ method: "PUT", path: `/challenge-tasks/${t.id}/days/${day}`, body: { done: !on } })} /><span className={on ? "done" : ""}>{t.name}</span></label></li>;
            })}
          </ul>
        </fieldset>
      )}
      <div className="challenge-days" role="group" aria-label="Days">
        {c.log.map((d, i) => (
          <button key={d.day} className={d.done ? "won" : d.ticked.length ? "part" : ""} disabled={d.day > today} aria-pressed={d.day === day}
            aria-label={`Day ${i + 1}, ${longDay(d.day)}${d.done ? ", done" : ""}`} onClick={() => setChosen(d.day === today ? null : d.day)}>{i + 1}</button>
        ))}
      </div>
      <ErrorText error={save.error} />
      <div className="row wrap">
        {c.missed.length > 0 && !c.finished && (
          <><p className="grow muted">{c.missed.length === 1 ? "1 day was" : `${c.missed.length} days were`} missed. Fill one in by tapping it, keep going, or start fresh.</p>
          <button className="button small" disabled={save.isPending} onClick={() => save.mutate({ method: "PATCH", path, body: { start: today } })}>Start over today</button></>
        )}
        <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
      </div>
      {celebration}
    </section>
  );
}

function ChallengeForm(props: { start: { name: string; days: number; tasks: string[] }; today: string; onClose: () => void }) {
  const [name, setName] = useState(props.start.name);
  const [days, setDays] = useState(String(props.start.days));
  const [start, setStart] = useState(props.today);
  const [tasks, setTasks] = useState(props.start.tasks);
  const save = useSave(props.onClose);
  return (
    <Dialog title="New challenge" onClose={props.onClose}>
      <Form submit="Start" busy={save.isPending} error={save.error} onSubmit={() => save.mutate({ method: "POST", path: "/challenges", body: { name, days: Number(days), start, tasks: tasks.filter((t) => t.trim()) } })}>
        <Field label="Name"><input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="pair">
          <Field label="How many days?"><input type="number" required min={2} max={400} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="First day"><input type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        </div>
        <fieldset>
          <legend>Every day</legend>
          {tasks.map((t, i) => (
            <div key={i} className="row">
              <input required={i === 0} maxLength={200} aria-label={`Thing ${i + 1} to do every day`} value={t} onChange={(e) => setTasks(tasks.map((x, j) => (j === i ? e.target.value : x)))} />
              {tasks.length > 1 && <button type="button" className="icon-button" aria-label={`Remove thing ${i + 1}`} onClick={() => setTasks(tasks.filter((_, j) => j !== i))}><X size={16} /></button>}
            </div>
          ))}
          {tasks.length < 12 && <button type="button" className="button small" onClick={() => setTasks([...tasks, ""])}><Plus size={16} /> Another</button>}
        </fieldset>
      </Form>
    </Dialog>
  );
}

/* ---------- Vision boards ---------- */

type Pin = VisionBoard["pins"][number];

function Boards() {
  const { data, error } = useGet<VisionBoard[]>("/boards");
  const [chosen, setChosen] = useState<number | null>(null);
  const [form, setForm] = useState<VisionBoard | "new" | null>(null);
  const [words, setWords] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const add = useSave(undefined, "pins");
  const board = data?.find((b) => b.id === chosen) ?? data?.[0];
  const pin = board?.pins.find((p) => p.id === open);
  return (
    <>
      <ErrorText error={error ?? add.error} />
      {data?.length === 0 && (
        <section className="card empty"><h2>Picture the life you're building</h2><p>Fill a board with photos and words that inspire you. Pictures stay on this Mac.</p><button className="button primary" onClick={() => setForm("new")}>Make a board</button></section>
      )}
      {board && (
        <>
          <div className="row wrap">
            {data!.length > 1 && <div className="tabs">{data!.map((b) => <button key={b.id} aria-pressed={b.id === board.id} onClick={() => setChosen(b.id)}>{b.name}</button>)}</div>}
            <button className="button small" onClick={() => setForm("new")}><Plus size={16} /> Board</button>
          </div>
          <section className="card">
            <header className="card-head board-head">
              <h2>{board.name}</h2>
              <PictureButton label="Pictures" many busy={add.isPending} onPick={(images) => images.forEach((image) => add.mutate({ method: "POST", path: `/boards/${board.id}/pins`, body: { image } }))} />
              <button className="button small" onClick={() => setWords(true)}><Plus size={16} /> Words</button>
              <button className="icon-button" aria-label={`Change ${board.name}`} onClick={() => setForm(board)}><Pencil size={16} /></button>
            </header>
            {!board.pins.length && <p className="muted">Add pictures you love, a verse, or a few words for the year.</p>}
            <div className="pins">
              {board.pins.map((p, i) => (
                <button key={p.id} className={p.has_image ? "pin" : `pin words tone-${(p.id % 3) + 1}`} aria-label={`Open ${p.text || `picture ${i + 1}`}`} onClick={() => setOpen(p.id)}>
                  {p.has_image && <img src={`/api/pins/${p.id}/image`} alt="" />}{p.text && <span>{p.text}</span>}
                </button>
              ))}
            </div>
          </section>
          {words && <WordsForm board={board} onClose={() => setWords(false)} />}
          {pin && <PinForm key={pin.id} board={board} pin={pin} onClose={() => setOpen(null)} />}
        </>
      )}
      {form && <BoardForm board={form === "new" ? undefined : form} onClose={() => setForm(null)} onMade={setChosen} />}
    </>
  );
}

function BoardForm({ board, onClose, onMade }: { board?: VisionBoard; onClose: () => void; onMade: (id: number) => void }) {
  const [name, setName] = useState(board?.name ?? "");
  const save = useSave<VisionBoard | undefined>((made) => { if (!board && made) onMade(made.id); onClose(); });
  const path = board ? `/boards/${board.id}` : "/boards";
  return (
    <Dialog title={board ? "Change board" : "New board"} onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error} onSubmit={() => save.mutate({ method: board ? "PUT" : "POST", path, body: { name } })}
        extra={board && <DeleteButton label="Delete board" busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}>
        <Field label="Name"><input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </Form>
    </Dialog>
  );
}

function WordsForm({ board, onClose }: { board: VisionBoard; onClose: () => void }) {
  const [text, setText] = useState("");
  const save = useSave(onClose);
  return (
    <Dialog title="Add words" onClose={onClose}>
      <Form submit="Add" busy={save.isPending} error={save.error} onSubmit={() => save.mutate({ method: "POST", path: `/boards/${board.id}/pins`, body: { text } })}>
        <Field label="Words"><textarea required rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </Form>
    </Dialog>
  );
}

function PinForm({ board, pin, onClose }: { board: VisionBoard; pin: Pin; onClose: () => void }) {
  const [text, setText] = useState(pin.text);
  const save = useSave(onClose);
  const move = useSave();
  const ids = board.pins.map((p) => p.id);
  const at = ids.indexOf(pin.id);
  const shift = (by: number) => {
    const order = ids.filter((id) => id !== pin.id);
    order.splice(at + by, 0, pin.id);
    move.mutate({ method: "PUT", path: `/boards/${board.id}/order`, body: { ids: order } });
  };
  return (
    <Dialog title={pin.has_image ? "Picture" : "Words"} onClose={onClose}>
      {pin.has_image && <img className="pin-full" src={`/api/pins/${pin.id}/image`} alt="" />}
      <Form submit="Save" busy={save.isPending} error={save.error ?? move.error} onSubmit={() => save.mutate({ method: "PUT", path: `/pins/${pin.id}`, body: { text } })}
        extra={<DeleteButton label="Take off the board" busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path: `/pins/${pin.id}` })} />}>
        <Field label={pin.has_image ? "Words with it (optional)" : "Words"}><textarea required={!pin.has_image} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div className="row"><span className="grow">Place on the board: {at + 1} of {ids.length}</span>
          <button type="button" className="icon-button" aria-label="Move earlier" disabled={at === 0 || move.isPending} onClick={() => shift(-1)}><ChevronLeft /></button>
          <button type="button" className="icon-button" aria-label="Move later" disabled={at === ids.length - 1 || move.isPending} onClick={() => shift(1)}><ChevronRight /></button>
        </div>
      </Form>
    </Dialog>
  );
}
