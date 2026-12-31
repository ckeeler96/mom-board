import { Annoyed, Bell, Droplet, Flame, Frown, Laugh, Meh, Pencil, Plus, Smile } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Day, type Habit, type HabitDay, type Project, type Todo, useGet, useSave } from "./api";
import { addDays, clock, format, longDay, shortDay } from "./dates";
import { FocusCard } from "./Focus";
import { Buddy } from "./Buddy";
import { OuraCard } from "./Oura";
import { useTabs } from "./tabs";
import { useCelebration } from "./Extras";
import { say } from "./toast";
import { Check, Choice, DeleteButton, Dialog, DuePicker, ErrorText, Field, Form, RemindPicker, Ring, Stepper } from "./ui";

const MOODS = ["Rough", "Low", "Okay", "Good", "Great"];
const FACES = [Frown, Annoyed, Meh, Smile, Laugh];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const IDEAS = {
  habit: ["Exercise", "Read", "Go outside", "Make the bed", "Bed on time"],
  vitamin: ["Multivitamin", "Vitamin D", "Magnesium", "B12"],
};

export function DailyPage({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null); // null follows today, past midnight too
  const day = chosen ?? today;
  const on = useTabs();
  const data = useGet<Day>(`/daily/${day}`);
  const go = (next: string) => setChosen(next >= today ? null : next);
  return (
    <>
      <header className="step-head">
        <button className="button small" disabled={day === today} onClick={() => setChosen(null)}>Today</button>
        <Stepper unit="day" lastReached={day === today} onStep={(by) => go(addDays(day, by))}>
          <h1>{day === today ? "Today" : shortDay(day)}</h1>
        </Stepper>
      </header>
      <ErrorText error={data.error} />
      {data.data && <Rings data={data.data} />}
      <div className="home-grid">
        <div className="stack">
          {data.data && <Habits title="Habits" kind="habit" data={data.data} />}
          {data.data && <Habits title="Vitamins" kind="vitamin" data={data.data} />}
          <Todos today={today} />
        </div>
        {data.data && (
          <div className="stack">
            <FocusCard day={day} isToday={day === today} />
            {on("oura") && <OuraCard day={day} isToday={day === today} />}
            <Measures data={data.data} isToday={day === today} />
            <Note key={day} day={day} saved={data.data.note} />
          </div>
        )}
      </div>
    </>
  );
}

/** The day in one look. A ring closes when that part of the day is done. */
function Rings({ data }: { data: Day }) {
  const count = (kind: Habit["kind"]) => {
    const due = data.habits.filter((h) => h.kind === kind && h.that_day.scheduled);
    return { done: due.filter((h) => h.that_day.done).length, total: due.length };
  };
  const rings = [
    { name: "Habits", ...count("habit"), color: undefined },
    { name: "Vitamins", ...count("vitamin"), color: "var(--ring-2)" },
    { name: "Water", done: data.water, total: data.water_goal, color: "var(--water)" },
  ].filter((r) => r.total > 0);
  return (
    <section className="card rings" aria-label="Progress">
      {rings.map((r) => (
        <div key={r.name}>
          <Ring heart share={r.done / r.total} text={`${r.done}/${r.total}`} color={r.color} label={`${r.name}: ${r.done} of ${r.total}`} />
          <span>{r.name}</span>
        </div>
      ))}
    </section>
  );
}

/* ---------- Habits and vitamins ---------- */

function Habits({ title, kind, data }: { title: string; kind: Habit["kind"]; data: Day }) {
  const [editing, setEditing] = useState<Habit | "new" | null>(null);
  const all = data.habits.filter((h) => h.kind === kind);
  const due = all.filter((h) => h.that_day.scheduled);
  const off = all.filter((h) => !h.that_day.scheduled);
  const celebration = useCelebration(data.day, due.filter((h) => h.that_day.done).length, kind === "habit" ? due.length : 0);
  const names = all.map((h) => h.name.toLowerCase());
  const ideas = IDEAS[kind].filter((name) => !names.includes(name.toLowerCase()));
  return (
    <section className="card">
      <header className="card-head">
        <h2>{title}</h2>
        {due.length > 0 && <span className="muted">{due.filter((h) => h.that_day.done).length} of {due.length}</span>}
        <button className="button small" aria-label={`Add to ${title.toLowerCase()}`} onClick={() => setEditing("new")}><Plus size={16} /> Add</button>
      </header>
      <ul className="list">{due.map((h) => <HabitRow key={h.id} habit={h} day={data.day} onEdit={setEditing} />)}</ul>
      {off.length > 0 && (
        <details>
          <summary>Not today ({off.length})</summary>
          <ul className="list">
            {off.map((h) => (
              <li key={h.id} className="row">
                <span className="grow">{h.name} <small>{h.weekdays.map((d) => WEEKDAYS[d]).join(", ")}</small></span>
                <button className="icon-button" aria-label={`Change ${h.name}`} onClick={() => setEditing(h)}><Pencil size={15} /></button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {kind === "vitamin" && all.some((h) => h.week.some((d) => d.taken)) && <DoseHistory vitamins={all} />}
      {ideas.length > 0 && (
        <div className="ideas">
          <p className="muted">Tap to add</p>
          <div className="bubbles">{ideas.map((name) => <Idea key={name} name={name} kind={kind} />)}</div>
        </div>
      )}
      {celebration}
      {editing && <HabitForm habit={editing === "new" ? undefined : editing} kind={kind} onClose={() => setEditing(null)} />}
    </section>
  );
}

/** A tap only adds it to the list. Checking it off is a separate step. */
function Idea({ name, kind }: { name: string; kind: Habit["kind"] }) {
  const add = useSave();
  return (
    <>
      <button className="bubble" disabled={add.isPending}
        onClick={() => add.mutate({ method: "POST", path: "/habits", body: { name, kind } })}>
        <Plus size={14} aria-hidden /> {name}
      </button>
      <ErrorText error={add.error} />
    </>
  );
}

function DoseHistory({ vitamins }: { vitamins: Habit[] }) {
  const amount = (d: HabitDay) => (d.taken ? `${d.taken}/${d.times}` : d.scheduled ? "–" : "");
  return (
    <details>
      <summary>Last 7 days</summary>
      <table className="recent doses">
        <thead><tr><td />{vitamins[0].week.map((d) => <th key={d.day} scope="col">{format(d.day, { weekday: "short" })}</th>)}</tr></thead>
        <tbody>
          {vitamins.map((v) => (
            <tr key={v.id}>
              <th scope="row">{v.name}</th>
              {v.week.map((d) => <td key={d.day} title={d.taken && d.dose ? `${d.dose} each` : undefined}>{amount(d)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function HabitRow({ habit, day, onEdit }: { habit: Habit; day: string; onEdit?: (habit: Habit) => void }) {
  const save = useSave(undefined, `habit-${habit.id}`);
  const { times, dose } = habit.that_day;
  // Show a tap at once, and keep taking taps while it saves.
  const [tapped, setTapped] = useState<number | null>(null);
  const taken = tapped ?? habit.that_day.taken;
  const done = taken >= times;
  const log = (next: number) => {
    setTapped(next);
    save.mutate(
      { method: "PUT", path: `/habits/${habit.id}/days/${day}`, body: { taken: next } },
      { onSettled: () => setTapped(null) }, // only runs for the newest tap
    );
  };
  const detail = [dose, times > 1 && `${taken} of ${times} taken`].filter(Boolean).join(" · ");
  const count = habit.week.filter((d) => d.done).length;
  const addDose = onEdit && habit.kind === "vitamin" && !dose && (
    <button className="link" onClick={() => onEdit(habit)}>Add dose</button>
  );
  return (
    <li className="habit">
      {times === 1 ? (
        <label>
          <Check label={habit.name} checked={done} onChange={() => log(done ? 0 : 1)} />
          <span><span className={done ? "done" : ""}>{habit.name}</span>{detail && <small>{detail}</small>}{addDose}</span>
        </label>
      ) : (
        <div className="doses-row">
          <span role="group" aria-label={`${habit.name} doses`}>
            {Array.from({ length: times }, (_, i) => i + 1).map((n) => (
              <Check key={n} label={`${habit.name}, dose ${n}`} checked={n <= taken} onChange={() => log(n === taken ? n - 1 : n)} />
            ))}
          </span>
          <span><span className={done ? "done" : ""}>{habit.name}</span><small>{detail}</small>{addDose}</span>
        </div>
      )}
      {habit.streak > 1 && <span className="flame" title="In a row" aria-label={`${habit.streak} in a row`}><Flame size={16} aria-hidden /> {habit.streak}</span>}
      {onEdit && (
        <>
          <span className="week-dots" role="img" aria-label={`Done ${count} of the last 7 days`}>
            {habit.week.map((d) => <i key={d.day} title={shortDay(d.day)} className={d.done ? "done" : d.scheduled ? "" : "off"} />)}
          </span>
          <button className="icon-button" aria-label={`Change ${habit.name}`} onClick={() => onEdit(habit)}><Pencil size={15} /></button>
        </>
      )}
      <ErrorText error={save.error} />
    </li>
  );
}

function HabitForm({ habit, kind, onClose }: { habit?: Habit; kind: Habit["kind"]; onClose: () => void }) {
  const [name, setName] = useState(habit?.name ?? "");
  const [often, setOften] = useState<"daily" | "some">(habit?.weekdays.length ? "some" : "daily");
  const [weekdays, setWeekdays] = useState(habit?.weekdays ?? []);
  const [dose, setDose] = useState(habit?.dose ?? "");
  const [times, setTimes] = useState(habit?.times ?? 1);
  const save = useSave(onClose);
  const path = habit ? `/habits/${habit.id}` : "/habits";
  return (
    <Dialog title={habit ? `Change ${habit.name}` : kind === "habit" ? "New habit" : "New vitamin"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending || (often === "some" && !weekdays.length)} error={save.error}
        onSubmit={() => save.mutate({ method: habit ? "PUT" : "POST", path, body: { name, kind, dose, times, weekdays: often === "some" ? weekdays : [] } })}
        extra={habit && (
          <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
        )}
      >
        <Field label="Name"><input required autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {kind === "vitamin" && (
          <div className="dose-fields">
            <Field label="Dose each time" hint="As written on the bottle, such as 2000 IU">
              <input maxLength={60} value={dose} onChange={(e) => setDose(e.target.value)} />
            </Field>
            <Field label="Times a day">
              <select value={times} onChange={(e) => setTimes(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}
              </select>
            </Field>
          </div>
        )}
        <Choice<"daily" | "some">
          legend="How often?" value={often} onChange={setOften}
          options={[{ value: "daily", label: "Every day" }, { value: "some", label: "Certain days" }]}
        />
        {often === "some" && (
          <div className="row wrap" role="group" aria-label="On these days">
            {[6, 0, 1, 2, 3, 4, 5].map((d) => (
              <button key={d} type="button" className="bubble" aria-pressed={weekdays.includes(d)}
                onClick={() => setWeekdays(weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d])}>
                {WEEKDAYS[d]}
              </button>
            ))}
          </div>
        )}
      </Form>
    </Dialog>
  );
}

/* ---------- Water, mood and energy ---------- */

function Measures({ data, isToday }: { data: Day; isToday: boolean }) {
  const save = useSave();
  const [goal, setGoal] = useState(false);
  const set = (body: Partial<Pick<Day, "mood" | "energy">>) =>
    save.mutate({ method: "PATCH", path: `/daily/${data.day}`, body });
  const drink = (water: number) => {
    const reached = isToday && data.water < data.water_goal && water >= data.water_goal;
    save.mutate({ method: "PATCH", path: `/daily/${data.day}`, body: { water } }, { onSuccess: () => { if (reached) say("Water goal met. Well done!"); } });
  };
  const glasses = Math.max(data.water_goal, data.water);
  const hasRecent = data.recent.some((r) => r.water || r.mood || r.energy);
  return (
    <section className="card">
      <header className="card-head">
        <h2>Water</h2>
        <span className="muted">{data.water} of {data.water_goal} glasses</span>
        <button className="icon-button" aria-label="Change water goal" onClick={() => setGoal(true)}><Pencil size={15} /></button>
      </header>
      <div className="water">
        {Array.from({ length: glasses }, (_, i) => i + 1).map((n) => (
          <button key={n} aria-label={`${n} ${n === 1 ? "glass" : "glasses"}`} aria-pressed={n <= data.water} disabled={save.isPending}
            onClick={() => drink(n === data.water ? n - 1 : n)}>
            <Droplet size={26} aria-hidden />
          </button>
        ))}
        {data.water >= data.water_goal && data.water < 50 && (
          <button aria-label="One more glass" disabled={save.isPending} onClick={() => drink(data.water + 1)}><Plus size={20} /></button>
        )}
      </div>
      <h2>Mood</h2>
      <Levels name="Mood" labels={MOODS} icons={FACES} value={data.mood} busy={save.isPending} onChange={(mood) => set({ mood })} />
      <h2>Energy</h2>
      <Levels name="Energy" labels={["1", "2", "3", "4", "5"]} value={data.energy} busy={save.isPending} onChange={(energy) => set({ energy })} />
      <ErrorText error={save.error} />
      {hasRecent && (
        <details>
          <summary>Last 7 days</summary>
          <table className="recent">
            <thead><tr><td />{data.recent.map((r) => <th key={r.day} scope="col">{format(r.day, { weekday: "short" })}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">Water</th>{data.recent.map((r) => <td key={r.day}>{r.water || "–"}</td>)}</tr>
              <tr><th scope="row">Mood</th>{data.recent.map((r) => <td key={r.day}>{r.mood ? MOODS[r.mood - 1] : "–"}</td>)}</tr>
              <tr><th scope="row">Energy</th>{data.recent.map((r) => <td key={r.day}>{r.energy ?? "–"}</td>)}</tr>
            </tbody>
          </table>
        </details>
      )}
      {goal && <GoalForm glasses={data.water_goal} onClose={() => setGoal(false)} />}
    </section>
  );
}

function Levels(props: { name: string; labels: string[]; icons?: typeof FACES; value: number | null; busy: boolean; onChange: (value: number | null) => void }) {
  return (
    <div className="levels" role="group" aria-label={props.name}>
      {props.labels.map((label, i) => {
        const Icon = props.icons?.[i];
        return <button key={label} aria-pressed={props.value === i + 1} disabled={props.busy}
          onClick={() => props.onChange(props.value === i + 1 ? null : i + 1)}>
          {Icon && <Icon size={24} aria-hidden />}{label}
        </button>;
      })}
    </div>
  );
}

function GoalForm({ glasses, onClose }: { glasses: number; onClose: () => void }) {
  const [value, setValue] = useState(glasses);
  const save = useSave(onClose);
  return (
    <Dialog title="Water goal" onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: "PUT", path: "/water-goal", body: { glasses: value } })}>
        <Field label="Glasses a day">
          <input type="number" required autoFocus min={1} max={30} value={value || ""} onChange={(e) => setValue(Number(e.target.value))} />
        </Field>
      </Form>
    </Dialog>
  );
}

/* ---------- The day's note ---------- */

/** Saves by itself shortly after typing stops, and right away when leaving the page or the day. */
function Note({ day, saved }: { day: string; saved: string }) {
  const [text, setText] = useState(saved);
  const save = useSave();
  const { mutate } = save;
  const latest = useRef(saved);
  const sent = useRef(saved);
  const flush = useCallback(() => {
    if (latest.current === sent.current) return;
    sent.current = latest.current;
    mutate({ method: "PATCH", path: `/daily/${day}`, body: { note: latest.current } });
  }, [day, mutate]);

  useEffect(() => {
    const timer = setTimeout(flush, 700);
    return () => clearTimeout(timer);
  }, [text, flush]);
  useEffect(() => flush, [flush]);
  // Show what another device wrote, unless something here is still unsaved.
  useEffect(() => {
    if (latest.current === sent.current && !save.isPending && !save.isError) {
      latest.current = sent.current = saved;
      setText(saved);
    }
  }, [saved, save.isPending, save.isError]);

  return (
    <section className="card">
      <header className="card-head">
        <h2>Note</h2>
        <small role="status">{save.isError ? "" : text !== saved ? "Saving…" : text && "Saved"}</small>
      </header>
      <textarea
        rows={6} maxLength={20000} aria-label={`Note for ${longDay(day)}`} placeholder="Anything about the day"
        value={text} onBlur={flush}
        onChange={(e) => {
          latest.current = e.target.value;
          setText(e.target.value);
        }}
      />
      {save.isError && (
        <>
          <ErrorText error={save.error} />
          <button className="button small" onClick={() => mutate({ method: "PATCH", path: `/daily/${day}`, body: { note: text } })}>Save again</button>
        </>
      )}
    </section>
  );
}

/* ---------- To-dos ---------- */

function Todos({ today }: { today: string }) {
  const todos = useGet<Todo[]>("/todos");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [editing, setEditing] = useState<Todo | null>(null);
  const [added, setAdded] = useState(0);
  const add = useSave(() => {
    setTitle("");
    setDue("");
    setAdded((n) => n + 1);
  });
  const open = todos.data?.filter((t) => !t.done_on) ?? [];
  const done = todos.data?.filter((t) => t.done_on) ?? [];
  return (
    <section className="card">
      <h2>To do</h2>
      <form
        className="add-todo"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ method: "POST", path: "/todos", body: { title, due: due || null } });
        }}
      >
        <input required maxLength={200} aria-label="New to-do" placeholder="Add something to do" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="button primary" aria-label="Add to-do" disabled={add.isPending}><Plus size={18} /></button>
        {(title || due) && <DuePicker key={added} today={today} value={due} onChange={setDue} />}
      </form>
      <ErrorText error={add.error ?? todos.error} />
      {todos.data && !open.length && (
        <div className="all-done"><Buddy night /><p className="muted">{done.length ? "All done! Time for a nap." : "Nothing yet."}</p></div>
      )}
      <ul className="list">{open.map((t) => <TodoRow key={t.id} todo={t} today={today} onEdit={setEditing} />)}</ul>
      {done.length > 0 && (
        <details>
          <summary>Done ({done.length})</summary>
          <ul className="list">{done.map((t) => <TodoRow key={t.id} todo={t} today={today} onEdit={setEditing} />)}</ul>
        </details>
      )}
      {open.length > 0 && <Buddy className="corner" />}
      {editing && <TodoForm todo={editing} today={today} onClose={() => setEditing(null)} />}
    </section>
  );
}

export function TodoRow({ todo, today, onEdit }: { todo: Todo; today: string; onEdit?: (todo: Todo) => void }) {
  const save = useSave();
  const done = save.isPending ? !todo.done_on : !!todo.done_on;
  const late = !done && !!todo.due && todo.due < today;
  return (
    <li className="todo">
      <label>
        <Check label={todo.title} checked={done} disabled={save.isPending}
          onChange={() => save.mutate({ method: "POST", path: `/todos/${todo.id}/done`, body: { done: !todo.done_on } })} />
        <span>
          <span className={done ? "done" : ""}>{todo.title}</span>
          {todo.due && (onEdit || late) && <small className={late ? "late" : ""}>{late ? `Was due ${shortDay(todo.due)}` : todo.due === today ? "Today" : shortDay(todo.due)}</small>}
          {!done && onEdit && todo.remind_at && <small className="remind-at"><Bell size={12} aria-hidden /> {shortDay(todo.remind_at)}, {clock(todo.remind_at)}</small>}
          {todo.notes && <small>{todo.notes}</small>}
        </span>
      </label>
      {onEdit && <button className="icon-button" aria-label={`Change ${todo.title}`} onClick={() => onEdit(todo)}><Pencil size={15} /></button>}
      <ErrorText error={save.error} />
    </li>
  );
}

/** Changes a to-do, or adds one when it has no id yet. */
export function TodoForm({ todo, today, onClose }: { todo: Partial<Todo>; today: string; onClose: () => void }) {
  const [form, setForm] = useState({
    title: todo.title ?? "", notes: todo.notes ?? "", due: todo.due ?? "", remind_at: todo.remind_at?.slice(0, 16) ?? "", project_id: todo.project_id ?? null,
  });
  const projects = useGet<Project[]>("/projects").data?.filter((p) => p.status !== "finished" || p.id === todo.project_id) ?? [];
  const save = useSave(onClose);
  const path = todo.id ? `/todos/${todo.id}` : "/todos";
  return (
    <Dialog title={todo.id ? "Change to-do" : "New to-do"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: todo.id ? "PUT" : "POST", path, body: { ...form, due: form.due || null, remind_at: form.remind_at || null } })}
        extra={todo.id && <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}
      >
        <Field label="What"><input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <div className="field"><span>Due</span><DuePicker today={today} value={form.due} onChange={(due) => setForm({ ...form, due })} /><small>Shows on Home and the calendar</small></div>
        {projects.length > 0 && (
          <Field label="Project">
            <select value={form.project_id ?? ""} onChange={(e) => setForm({ ...form, project_id: Number(e.target.value) || null })}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        <div className="field"><span>Remind me</span><RemindPicker day={form.due || today} value={form.remind_at} onChange={(remind_at) => setForm({ ...form, remind_at })} /></div>
        <Field label="Notes"><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}
