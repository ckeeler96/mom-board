import { type DragEndEvent, DndContext, MouseSensor, pointerWithin, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Clapperboard, Pencil, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type CalendarItem, type Goal, type Project, type Todo, useGet, useSave } from "./api";
import { TodoForm } from "./Daily";
import { addDays, clock, covers, dayRange, format, longDay, shortDay, toDate } from "./dates";
import { Buddy } from "./Buddy";
import { Recap } from "./Recap";
import { useTabs } from "./tabs";
import { Check, Choice, DeleteButton, Dialog, ErrorText, Field, Form, Ring, Stepper } from "./ui";

type View = "week" | "year" | "projects";
const VIEWS: { id: View; name: string }[] = [{ id: "week", name: "Week" }, { id: "year", name: "Year" }, { id: "projects", name: "Projects" }];
const fingers = matchMedia("(pointer: coarse)").matches;
const weekOf = (day: string) => addDays(day, -toDate(day).getDay()); // weeks start on Sunday

export function PlannerPage({ today }: { today: string }) {
  const [view, setView] = useState<View>("week");
  const [first, setFirst] = useState(() => weekOf(today));
  const [recap, setRecap] = useState<number | null>(null);
  const year = Number(today.slice(0, 4));
  return (
    <>
      <header className="page-head">
        <h1>Planner</h1>
        <Buddy outfit="glasses" className="head-buddy" />
        <div className="tabs">
          {VIEWS.map((v) => <button key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}>{v.name}</button>)}
        </div>
      </header>
      {view === "week" && <Week today={today} first={first} onTurn={setFirst} />}
      {view === "year" && <Year today={today} onOpen={(day) => { setFirst(weekOf(day)); setView("week"); }} onRecap={setRecap} thisYear={year} />}
      {view === "projects" && <Projects today={today} />}
      {recap && <Recap year={recap} onClose={() => setRecap(null)} />}
    </>
  );
}

/* ---------- The week ---------- */

function Week({ today, first, onTurn }: { today: string; first: string; onTurn: (day: string) => void }) {
  const last = addDays(first, 6);
  const todos = useGet<Todo[]>("/todos");
  const calendar = useGet<CalendarItem[]>(`/calendar?from=${first}&to=${last}`);
  const [form, setForm] = useState<Partial<Todo> | null>(null);
  const [moved, setMoved] = useState<Record<number, string | null>>({}); // where things were just dropped, until that's saved
  const move = useSave(undefined, "planner");
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );
  const all = (todos.data ?? []).map((t) => (t.id in moved ? { ...t, due: moved[t.id] } : t));
  const drop = ({ active, over }: DragEndEvent) => {
    const todo = all.find((t) => t.id === active.id);
    if (!over || !todo) return;
    const due = over.id === "unplanned" ? null : String(over.id);
    if (todo.due === due) return;
    setMoved((now) => ({ ...now, [todo.id]: due }));
    move.mutate({ method: "POST", path: `/todos/${todo.id}/move`, body: { due } }, { onSettled: () => setMoved({}) }); // only runs for the newest move
  };
  const missed = all.filter((t) => !t.done_on && t.due && t.due < today && t.due < first);
  const unplanned = all.filter((t) => !t.done_on && !t.due);
  const thisWeek = weekOf(today);
  return (
    <>
      <div className="step-head">
        <button className="button small" disabled={first === thisWeek} onClick={() => onTurn(thisWeek)}>This week</button>
        <Stepper unit="week" onStep={(by) => onTurn(addDays(first, by * 7))}><h2 className="range-title">{dayRange(first, last)}</h2></Stepper>
      </div>
      <ErrorText error={todos.error ?? calendar.error ?? move.error} />
      <p className="muted hint">{fingers ? "Press and hold a to-do to move it to another day. Tap it to change it." : "Drag a to-do to another day. Click it to change it."}</p>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={drop}>
        <div className="week planner">
          {Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((day) => {
            const plans = calendar.data?.filter((c) => c.type !== "todo" && c.type !== "reading" && covers(c, day)) ?? [];
            const due = all.filter((t) => t.due === day);
            return (
              <Drop key={day} id={day} label={longDay(day)} today={day === today}>
                <header className="row">
                  <h3 className="grow">{format(day, { weekday: "short" })} <span className="number">{Number(day.slice(8))}</span></h3>
                  <button className="icon-button" aria-label={`Add a to-do on ${longDay(day)}`} onClick={() => setForm({ due: day })}><Plus size={16} /></button>
                </header>
                {plans.map((c) => (
                  <p key={`${c.type} ${c.id} ${c.start}`} className={`plan-line ${c.type}`}>{!c.all_day && c.start.startsWith(day) && <small>{clock(c.start)}</small>}{c.title}</p>
                ))}
                {due.map((t) => <TodoCard key={t.id} todo={t} onTap={() => setForm(t)} />)}
              </Drop>
            );
          })}
        </div>
        <Drop id="unplanned" label="Not planned yet" className="unplanned">
          <header className="card-head">
            <h2>Not planned yet</h2>
            <button className="button small" onClick={() => setForm({})}><Plus size={16} /> To-do</button>
          </header>
          {!unplanned.length && !missed.length && todos.data && <p className="muted">Everything has a day. Drop a to-do here to decide later.</p>}
          <div className="todo-cards">
            {missed.map((t) => <TodoCard key={t.id} todo={t} late={`Was for ${shortDay(t.due!)}`} onTap={() => setForm(t)} />)}
            {unplanned.map((t) => <TodoCard key={t.id} todo={t} onTap={() => setForm(t)} />)}
          </div>
        </Drop>
      </DndContext>
      {form && <TodoForm todo={form} today={today} onClose={() => setForm(null)} />}
    </>
  );
}

function Drop(props: { id: string; label: string; today?: boolean; className?: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: props.id });
  return (
    <section ref={setNodeRef} className={`card ${props.className ?? ""}${isOver ? " over" : ""}`} aria-label={props.label} aria-current={props.today ? "date" : undefined}>
      {props.children}
    </section>
  );
}

function TodoCard({ todo, late, onTap }: { todo: Todo; late?: string; onTap: () => void }) {
  const { listeners, setNodeRef, transform, isDragging } = useDraggable({ id: todo.id, disabled: !!todo.done_on });
  const save = useSave();
  return (
    <div ref={setNodeRef} className={`todo-card${isDragging ? " dragging" : ""}`} style={{ transform: CSS.Translate.toString(transform) }} {...listeners}>
      <Check label={todo.title} checked={!!todo.done_on} disabled={save.isPending}
        onChange={() => save.mutate({ method: "POST", path: `/todos/${todo.id}/done`, body: { done: !todo.done_on } })} />
      <button onClick={onTap}><span className={todo.done_on ? "done" : ""}>{todo.title}</span>{late && <small>{late}</small>}</button>
    </div>
  );
}

/* ---------- The year ---------- */

function Year(props: { today: string; thisYear: number; onOpen: (day: string) => void; onRecap: (year: number) => void }) {
  const { today, thisYear } = props;
  const [year, setYear] = useState(thisYear);
  const items = useGet<CalendarItem[]>(`/calendar?from=${year}-01-01&to=${year}-12-31`);
  const goalsOn = useTabs()("goals");
  const goals = useGet<Goal[]>("/goals", { enabled: goalsOn }).data ?? [];
  const projects = useGet<Project[]>("/projects").data ?? [];
  const plans = items.data?.filter((i) => i.type === "event" || i.type === "trip" || i.type === "flight" || i.type === "drive") ?? [];
  // A month lists what shapes it: trips, whole-day events and what is due. Everything else shows as a dot on its day.
  const big = [
    ...plans.filter((i) => i.type === "trip" || (i.type === "event" && i.all_day && !i.repeats)).map((i) => ({ key: `${i.type} ${i.id}`, day: i.start.slice(0, 10), end: i.end.slice(0, 10), kind: i.type as string, title: i.title })),
    ...goals.filter((g) => goalsOn && g.due && !g.done_on).map((g) => ({ key: `goal ${g.id}`, day: g.due!, end: g.due!, kind: "goal", title: `Goal: ${g.title}` })),
    ...projects.filter((p) => p.due && p.status !== "finished").map((p) => ({ key: `project ${p.id}`, day: p.due!, end: p.due!, kind: "todo", title: `Due: ${p.name}` })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  return (
    <>
      <div className="step-head">
        <button className="button small" disabled={year === thisYear} onClick={() => setYear(thisYear)}>This year</button>
        <Stepper unit="year" onStep={(by) => setYear(year + by)}><h2>{year}</h2></Stepper>
        {year <= thisYear && <button className="button small" onClick={() => props.onRecap(year)}><Clapperboard size={16} aria-hidden /> {year} wrapped</button>}
      </div>
      <ErrorText error={items.error} />
      <div className="year">
        {Array.from({ length: 12 }, (_, m) => {
          const start = `${year}-${String(m + 1).padStart(2, "0")}-01`;
          const days = new Date(year, m + 1, 0).getDate();
          const end = addDays(start, days - 1);
          const here = big.filter((b) => b.day <= end && b.end >= start);
          return (
            <section key={m} className="card" aria-label={format(start, { month: "long" })} aria-current={today >= start && today <= end ? "date" : undefined}>
              <button className="month-name" onClick={() => props.onOpen(today >= start && today <= end ? today : start)} aria-label={`Plan ${format(start, { month: "long" })}`}><h3>{format(start, { month: "long" })}</h3></button>
              <div className="tiny-month" aria-hidden>
                {Array.from({ length: toDate(start).getDay() }, (_, i) => <span key={`x${i}`} />)}
                {Array.from({ length: days }, (_, i) => addDays(start, i)).map((day) => {
                  const on = plans.filter((p) => covers(p, day));
                  return <span key={day} className={on.some((p) => p.type !== "event") ? "away" : on.length ? "busy" : ""} data-today={day === today || undefined}>{Number(day.slice(8))}</span>;
                })}
              </div>
              {here.length > 0 && (
                <ul className="year-list">
                  {here.map((b) => <li key={b.key}><i className={`dot ${b.kind}`} aria-hidden /><span>{b.title} <small>{format(b.day < start ? start : b.day, { month: "short", day: "numeric" })}</small></span></li>)}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

/* ---------- Projects ---------- */

function Projects({ today }: { today: string }) {
  const { data, error } = useGet<Project[]>("/projects");
  const [form, setForm] = useState<Project | "new" | null>(null);
  const finished = data?.filter((p) => p.status === "finished") ?? [];
  const open = data?.filter((p) => p.status !== "finished") ?? [];
  const add = <button className="button primary" onClick={() => setForm("new")}><Plus size={18} /> Project</button>;
  return (
    <>
      <ErrorText error={error} />
      {data?.length === 0 ? (
        <section className="card empty"><h2>What are you working on?</h2><p>A project groups to-dos that belong together, such as planning a party or redoing a room. They show on your days like any other to-do.</p>{add}</section>
      ) : <div>{add}</div>}
      <div className="project-grid">{open.map((p) => <ProjectCard key={p.id} project={p} today={today} onEdit={() => setForm(p)} />)}</div>
      {finished.length > 0 && (
        <details className="card">
          <summary>Finished projects ({finished.length})</summary>
          <div className="project-grid">{finished.map((p) => <ProjectCard key={p.id} project={p} today={today} onEdit={() => setForm(p)} />)}</div>
        </details>
      )}
      {form && <ProjectForm project={form === "new" ? undefined : form} today={today} onClose={() => setForm(null)} />}
    </>
  );
}

function ProjectCard({ project, today, onEdit }: { project: Project; today: string; onEdit: () => void }) {
  const [title, setTitle] = useState("");
  const [editing, setEditing] = useState<Todo | null>(null);
  const save = useSave();
  const add = useSave(() => setTitle(""));
  const late = project.due && project.due < today && project.status !== "finished";
  return (
    <section className="card">
      <header className="card-head">
        {project.total > 0 && <Ring heart share={project.done / project.total} text={`${project.done}/${project.total}`} label={`${project.done} of ${project.total} done`} />}
        <div className="grow">
          <h2>{project.name}</h2>
          <p className="muted">{[project.status === "paused" && "Paused", project.due && `${late ? "Was due" : "Due"} ${shortDay(project.due)}`].filter(Boolean).join(" · ")}</p>
        </div>
        <button className="icon-button" aria-label={`Change ${project.name}`} onClick={onEdit}><Pencil size={16} /></button>
      </header>
      {project.notes && <p className="notes-text">{project.notes}</p>}
      <ul className="list">
        {project.todos.map((t) => (
          <li key={t.id} className="todo-card">
            <Check label={t.title} checked={!!t.done_on} disabled={save.isPending} onChange={() => save.mutate({ method: "POST", path: `/todos/${t.id}/done`, body: { done: !t.done_on } })} />
            <button onClick={() => setEditing(t)}><span className={t.done_on ? "done" : ""}>{t.title}</span>{t.due && !t.done_on && <small>{shortDay(t.due)}</small>}</button>
          </li>
        ))}
      </ul>
      <form className="add-todo" onSubmit={(e) => { e.preventDefault(); add.mutate({ method: "POST", path: "/todos", body: { title, project_id: project.id } }); }}>
        <input required maxLength={200} aria-label={`New step for ${project.name}`} placeholder="Add a step" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="button primary" aria-label="Add step" disabled={add.isPending}><Plus size={18} /></button>
      </form>
      <ErrorText error={save.error ?? add.error} />
      {editing && <TodoForm todo={editing} today={today} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ProjectForm({ project, today, onClose }: { project?: Project; today: string; onClose: () => void }) {
  const [form, setForm] = useState({ name: project?.name ?? "", notes: project?.notes ?? "", status: project?.status ?? ("active" as const), due: project?.due ?? "" });
  const [dated, setDated] = useState(!!project?.due);
  const save = useSave(onClose);
  const path = project ? `/projects/${project.id}` : "/projects";
  return (
    <Dialog title={project ? "Change project" : "New project"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: project ? "PUT" : "POST", path, body: { ...form, due: (dated && form.due) || null } })}
        extra={project && <DeleteButton label="Delete, keep its to-dos" busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}
      >
        <Field label="Name"><input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <DateChoice label="Finish by" on={dated} value={form.due} fallback={addDays(today, 30)} onChange={(on, due) => { setDated(on); setForm({ ...form, due }); }} />
        {project && (
          <Choice legend="How is it going?" value={form.status} onChange={(status) => setForm({ ...form, status })}
            options={[{ value: "active", label: "Working on it" }, { value: "paused", label: "Paused" }, { value: "finished", label: "Finished" }]} />
        )}
        <Field label="Notes"><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

/** An optional date. The box only shows once there is a date, since Safari draws an empty one as today. */
export function DateChoice(props: { label: string; on: boolean; value: string; fallback: string; onChange: (on: boolean, value: string) => void }) {
  return (
    <div className="field">
      <span>{props.label}</span>
      <div className="due" role="group" aria-label={`${props.label} (optional)`}>
        <button type="button" className="bubble" aria-pressed={!props.on} onClick={() => props.onChange(false, props.value)}>No date</button>
        <button type="button" className="bubble" aria-pressed={props.on} onClick={() => props.onChange(true, props.value || props.fallback)}>Pick a date</button>
        {props.on && <input type="date" required aria-label={props.label} value={props.value} onChange={(e) => props.onChange(true, e.target.value)} />}
      </div>
    </div>
  );
}
