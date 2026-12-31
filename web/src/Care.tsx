import { closestCenter, DndContext, type DragEndEvent, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Moon, Pencil, Plus, ShoppingBasket, Sun } from "lucide-react";
import { useState } from "react";
import { type Area, type Care, type CareProduct, type CareStep, useGet, useSave } from "./api";
import { addDays, format, shortDay, toDay } from "./dates";
import { Buddy } from "./Buddy";
import { useTabs } from "./tabs";
import { say } from "./toast";
import { Check, Choice, DeleteButton, Dialog, ErrorText, Field, Form, Stepper } from "./ui";

type Part = CareStep["part"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const IDEAS: Record<Part, { name: string; area: Area }[]> = {
  morning: [{ name: "Cleanser", area: "skin" }, { name: "Moisturizer", area: "skin" }, { name: "Sunscreen", area: "skin" }],
  evening: [{ name: "Take off makeup", area: "skin" }, { name: "Cleanser", area: "skin" }, { name: "Moisturizer", area: "skin" }, { name: "Wash hair", area: "hair" }],
};

export function CarePage({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null); // null follows today, past midnight too
  const day = chosen ?? today;
  const { data, error } = useGet<Care>(`/care/${day}`);
  const go = (next: string) => setChosen(next === today ? null : next);
  return (
    <>
      <header className="step-head">
        <button className="button small" disabled={day === today} onClick={() => setChosen(null)}>Today</button>
        <Stepper unit="day" onStep={(by) => go(addDays(day, by))}><h1>{day === today ? "Skin & Hair" : shortDay(day)}</h1></Stepper>
      </header>
      <ErrorText error={error} />
      {data && (
        <div className="home-grid">
          <div className="stack">
            <Routine part="morning" care={data} day={day} today={today} />
            <Routine part="evening" care={data} day={day} today={today} />
          </div>
          <div className="stack">
            <section className="card">
              <h2>The week</h2>
              <ul className="care-week">
                {data.week.map((d) => (
                  <li key={d.day}>
                    <button aria-current={d.day === day ? "date" : undefined} onClick={() => go(d.day)}>
                      <span>{d.day === today ? "Today" : format(d.day, { weekday: "short", day: "numeric" })}</span>
                      <span className={d.special.length ? "" : "muted"}>{d.special.join(", ") || (d.total ? "Every-day steps" : "Nothing")}</span>
                      <small>{d.done > 0 && `${d.done} of ${d.total}`}</small>
                    </button>
                  </li>
                ))}
              </ul>
              <Buddy className="corner" outfit="spa" />
            </section>
            <Products products={data.products} />
          </div>
        </div>
      )}
    </>
  );
}

function Routine({ part, care, day, today }: { part: Part; care: Care; day: string; today: string }) {
  const [editing, setEditing] = useState<CareStep | "new" | null>(null);
  const all = care.steps.filter((s) => s.part === part);
  const [moved, setMoved] = useState<number[] | null>(null); // the newest order, until it's saved
  const due = all.filter((s) => s.scheduled);
  if (moved) due.sort((a, b) => moved.indexOf(a.id) - moved.indexOf(b.id));
  const off = all.filter((s) => !s.scheduled);
  const ideas = IDEAS[part].filter((i) => !all.some((s) => s.name.toLowerCase() === i.name.toLowerCase()));
  const save = useSave(undefined, `care-order-${part}`);
  const add = useSave();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const drop = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = due.map((s) => s.id);
    const order = arrayMove(ids, ids.indexOf(Number(active.id)), ids.indexOf(Number(over.id)));
    setMoved(order);
    save.mutate({ method: "PUT", path: "/care/steps/order", body: { step_ids: order } }, { onSettled: () => setMoved(null) });
  };
  const Icon = part === "morning" ? Sun : Moon;
  return (
    <section className="card">
      <header className="card-head">
        <Icon size={20} aria-hidden /><h2>{part === "morning" ? "Morning" : "Evening"}</h2>
        {due.length > 0 && day <= today && <span className="muted">{due.filter((s) => s.done).length} of {due.length}</span>}
        <button className="button small" aria-label={`Add a step to the ${part}`} onClick={() => setEditing("new")}><Plus size={16} /> Add</button>
      </header>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
        <SortableContext items={due.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <ul className="list">
            {due.map((s) => (
              <StepRow key={s.id} step={s} day={day} future={day > today} sortable={due.length > 1}
                product={care.products.find((p) => p.id === s.product_id)} onEdit={() => setEditing(s)} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <ErrorText error={save.error ?? add.error} />
      {off.length > 0 && (
        <details>
          <summary>Other days ({off.length})</summary>
          <ul className="list">
            {off.map((s) => (
              <li key={s.id} className="row">
                <span className="grow">{s.name} <small>{s.weekdays.map((d) => WEEKDAYS[d]).join(", ")}</small></span>
                <button className="icon-button" aria-label={`Change ${s.name}`} onClick={() => setEditing(s)}><Pencil size={15} /></button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {ideas.length > 0 && (
        <div className="ideas">
          <p className="muted">Tap to add</p>
          <div className="bubbles">
            {ideas.map((i) => (
              <button key={i.name} className="bubble" disabled={add.isPending} onClick={() => add.mutate({ method: "POST", path: "/care/steps", body: { ...i, part } })}>
                <Plus size={14} aria-hidden /> {i.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {editing && <StepForm step={editing === "new" ? undefined : editing} part={part} products={care.products} onClose={() => setEditing(null)} />}
    </section>
  );
}

function StepRow(props: { step: CareStep; day: string; future: boolean; sortable: boolean; product?: CareProduct; onEdit: () => void }) {
  const { step } = props;
  const save = useSave();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: step.id, disabled: !props.sortable });
  const done = save.isPending ? !step.done : step.done;
  const details = [props.product?.name, step.area === "hair" && "Hair", step.weekdays.length > 0 && step.weekdays.map((d) => WEEKDAYS[d]).join(", ")].filter(Boolean).join(" · ");
  return (
    <li ref={setNodeRef} className={`care-step${isDragging ? " dragging" : ""}`} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <label>
        <Check label={step.name} checked={done} disabled={save.isPending || props.future}
          onChange={() => save.mutate({ method: "PUT", path: `/care/steps/${step.id}/days/${props.day}`, body: { done: !step.done } })} />
        <span><span className={done ? "done" : ""}>{step.name}</span>{details && <small>{details}</small>}</span>
      </label>
      <ErrorText error={save.error} />
      <button className="icon-button" aria-label={`Change ${step.name}`} onClick={props.onEdit}><Pencil size={15} /></button>
      {props.sortable && (
        <button ref={setActivatorNodeRef} className="icon-button grip" {...attributes} {...listeners} aria-label={`Move ${step.name}`}><GripVertical size={17} /></button>
      )}
    </li>
  );
}

const AREAS: { value: Area; label: string }[] = [{ value: "skin", label: "Skin" }, { value: "hair", label: "Hair" }];

function AreaBubbles({ value, onChange }: { value: Area; onChange: (area: Area) => void }) {
  return (
    <div className="bubbles" role="group" aria-label="For">
      {AREAS.map((a) => <button key={a.value} type="button" className="bubble" aria-pressed={value === a.value} onClick={() => onChange(a.value)}>{a.label}</button>)}
    </div>
  );
}

function StepForm({ step, part, products, onClose }: { step?: CareStep; part: Part; products: CareProduct[]; onClose: () => void }) {
  const [form, setForm] = useState({
    name: step?.name ?? "", area: step?.area ?? ("skin" as Area), part: step?.part ?? part,
    weekdays: step?.weekdays ?? [], product_id: step?.product_id ?? null,
  });
  const save = useSave(onClose);
  const path = step ? `/care/steps/${step.id}` : "/care/steps";
  const flip = (d: number) => setForm({ ...form, weekdays: form.weekdays.includes(d) ? form.weekdays.filter((x) => x !== d) : [...form.weekdays, d] });
  return (
    <Dialog title={step ? "Change step" : "New step"} onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: step ? "PUT" : "POST", path, body: form })}
        extra={step && <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}>
        <Field label="Step"><input required autoFocus={!step} maxLength={200} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <AreaBubbles value={form.area} onChange={(area) => setForm({ ...form, area })} />
        <div className="field">
          <span>When</span>
          <div className="bubbles" role="group" aria-label="When">
            {(["morning", "evening"] as Part[]).map((p) => (
              <button key={p} type="button" className="bubble" aria-pressed={form.part === p} onClick={() => setForm({ ...form, part: p })}>{p === "morning" ? "Morning" : "Evening"}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Days</span>
          <div className="bubbles" role="group" aria-label="Days">
            {[6, 0, 1, 2, 3, 4, 5].map((d) => <button key={d} type="button" className="bubble" aria-pressed={form.weekdays.includes(d)} onClick={() => flip(d)}>{WEEKDAYS[d]}</button>)}
          </div>
          <small>None chosen means every day</small>
        </div>
        {products.length > 0 && (
          <Field label="Product (optional)">
            <select value={form.product_id ?? ""} onChange={(e) => setForm({ ...form, product_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">None</option>
              {products.filter((p) => p.status !== "finished" || p.id === form.product_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
      </Form>
    </Dialog>
  );
}

/* ---------- Products ---------- */

const STATUS = { using: "Using now", want: "Want to try", finished: "Used up" } as const;

function Products({ products }: { products: CareProduct[] }) {
  const [editing, setEditing] = useState<CareProduct | "new" | null>(null);
  const groups = (["using", "want", "finished"] as const).map((status) => ({ status, items: products.filter((p) => p.status === status) }));
  return (
    <section className="card">
      <header className="card-head">
        <h2>Products</h2>
        <button className="button small" aria-label="Add a product" onClick={() => setEditing("new")}><Plus size={16} /> Add</button>
      </header>
      {!products.length && <p className="muted">Keep track of what you use, what you want to try, and what worked.</p>}
      {groups.filter((g) => g.items.length).map((g) => g.status === "finished" ? (
        <details key={g.status}>
          <summary>{STATUS[g.status]} ({g.items.length})</summary>
          <ul className="list">{g.items.map((p) => <ProductRow key={p.id} product={p} onEdit={setEditing} />)}</ul>
        </details>
      ) : (
        <div key={g.status}>
          <h3>{STATUS[g.status]}</h3>
          <ul className="list">{g.items.map((p) => <ProductRow key={p.id} product={p} onEdit={setEditing} />)}</ul>
        </div>
      ))}
      {editing && <ProductForm product={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ProductRow({ product: p, onEdit }: { product: CareProduct; onEdit: (p: CareProduct) => void }) {
  const on = useTabs();
  const buy = useSave(() => say(`${p.name} is on the grocery list`));
  return (
    <li className="row">
      <button className="item grow" aria-label={`Open ${p.name}`} onClick={() => onEdit(p)}>
        <span>
          <strong>{p.name}</strong>
          <small>{[p.area === "hair" ? "Hair" : "Skin", p.opened_on && `Opened ${format(p.opened_on, { month: "short", day: "numeric", year: "numeric" })}`].filter(Boolean).join(" · ")}</small>
          {p.notes && <small className="excerpt">{p.notes}</small>}
        </span>
      </button>
      {on("meals") && (
        <button className="icon-button" aria-label={`Add ${p.name} to the grocery list`} title="Add to the grocery list" disabled={buy.isPending}
          onClick={() => buy.mutate({ method: "POST", path: "/groceries/items", body: { name: p.name } })}><ShoppingBasket size={17} /></button>
      )}
      <ErrorText error={buy.error} />
    </li>
  );
}

function ProductForm({ product, onClose }: { product?: CareProduct; onClose: () => void }) {
  const [form, setForm] = useState({
    name: product?.name ?? "", area: product?.area ?? ("skin" as Area), status: product?.status ?? ("using" as CareProduct["status"]),
    opened_on: product?.opened_on ?? "", notes: product?.notes ?? "",
  });
  const save = useSave(onClose);
  const path = product ? `/care/products/${product.id}` : "/care/products";
  return (
    <Dialog title={product ? "Change product" : "New product"} onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: product ? "PUT" : "POST", path, body: { ...form, opened_on: form.opened_on || null } })}
        extra={product && <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}>
        <Field label="Name"><input required autoFocus={!product} maxLength={200} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <AreaBubbles value={form.area} onChange={(area) => setForm({ ...form, area })} />
        <Choice legend="Where it stands" value={form.status} onChange={(status) => setForm({ ...form, status })}
          options={(Object.keys(STATUS) as CareProduct["status"][]).map((value) => ({ value, label: STATUS[value] }))} />
        <Field label="Notes" hint="How it worked, where to buy it"><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        {form.opened_on
          ? <Field label="Opened on"><input type="date" value={form.opened_on} onChange={(e) => setForm({ ...form, opened_on: e.target.value })} /></Field>
          : <button type="button" className="button small" style={{ justifySelf: "start" }} onClick={() => setForm({ ...form, opened_on: toDay(new Date()) })}>Add the day it was opened</button>}
      </Form>
    </Dialog>
  );
}

