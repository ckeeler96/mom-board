import { DndContext, type DragEndEvent, MouseSensor, pointerWithin, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { ListPlus, Pencil, Plus, Store as StoreIcon, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  type Groceries, type GroceryItem, type Meal, type PlannedMeal, type Slot, type Store, useGet, useSave,
} from "./api";
import { addDays, dayRange, format, longDay, toDate } from "./dates";
import { AvoidForm, inMeal, mayHave, MayHave, useAvoid, usePlannedCheck } from "./Avoid";
import { Buddy } from "./Buddy";
import { say } from "./toast";
import { Check, Choice, DeleteButton, Dialog, ErrorText, Field, Form, Stepper } from "./ui";

export const slots: { id: Slot; name: string }[] = [
  { id: "breakfast", name: "Breakfast" },
  { id: "lunch", name: "Lunch" },
  { id: "dinner", name: "Dinner" },
  { id: "snack", name: "Snack" },
];
const views = [
  { id: "week", name: "This week" },
  { id: "groceries", name: "Groceries" },
  { id: "recipes", name: "Recipes" },
] as const;
type View = (typeof views)[number]["id"];
const VIEW_KEY = "meals-view";
/** Choose which part of Meals opens next, for links from other pages. */
export const openMealsAt = (view: View) => localStorage.setItem(VIEW_KEY, view);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What sits under a planned meal's name: eating out, who's coming, and for how many. */
export const mealDetail = (m: PlannedMeal) =>
  [m.eating_out && "Eating out", m.guests && `With ${m.guests}`, m.people > 1 && `${m.people} people`]
    .filter(Boolean).join(" · ");

export function MealsPage({ today }: { today: string }) {
  // Each device reopens where it was left, so the phone can stay on the grocery list.
  const [view, setView] = useState<View>(() => views.find((v) => v.id === localStorage.getItem(VIEW_KEY))?.id ?? "week");
  const avoid = useAvoid();
  const [choosing, setChoosing] = useState(false);
  const show = (next: View) => {
    openMealsAt(next);
    setView(next);
  };
  return (
    <>
      <header className="page-head">
        <h1>Meals</h1>
        <div className="tabs">
          {views.map((v) => (
            <button key={v.id} aria-pressed={view === v.id} onClick={() => show(v.id)}>{v.name}</button>
          ))}
        </div>
        <button className="button" onClick={() => setChoosing(true)}><TriangleAlert size={17} aria-hidden /> Foods to avoid{avoid.length > 0 && ` (${avoid.length})`}</button>
        <Buddy className="push head-buddy" outfit="chef" />
      </header>
      {view === "week" && <Week today={today} onShowList={() => show("groceries")} />}
      {view === "groceries" && <GroceryList />}
      {view === "recipes" && <Recipes />}
      {choosing && <AvoidForm onClose={() => setChoosing(false)} />}
    </>
  );
}

/* ---------- The week ---------- */

const fingers = matchMedia("(pointer: coarse)").matches;
type Target = { day: string; slot: Slot; entry?: PlannedMeal };

function Week({ today, onShowList }: { today: string; onShowList: () => void }) {
  const thisWeek = addDays(today, -toDate(today).getDay()); // weeks start on Sunday
  const [first, setFirst] = useState(thisWeek);
  const [target, setTarget] = useState<Target | null>(null);
  const last = addDays(first, 6);
  const plan = useGet<PlannedMeal[]>(`/meal-plan?from=${first}&to=${last}`);
  const shop = useSave<{ meals: number }>();
  const [earlier, setEarlier] = useState(false); // on a phone, the week starts at today
  // A moved meal shows in its new place at once, and stays movable while that saves.
  const [moved, setMoved] = useState<Record<number, { day: string; slot: Slot }>>({});
  const planned = (plan.data ?? []).map((m) => ({ ...m, ...moved[m.id] }));
  const move = useSave(undefined, "meal-move");
  // A short press-and-hold on touch screens keeps normal scrolling working.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );
  const drop = ({ active, over }: DragEndEvent) => {
    const m = planned.find((x) => x.id === active.id);
    const to = over?.data.current as { day: string; slot: Slot } | undefined;
    if (!m || !to || (m.day === to.day && m.slot === to.slot)) return;
    setMoved((now) => ({ ...now, [m.id]: to }));
    const { title, meal_id, eating_out, people, guests } = m;
    move.mutate(
      { method: "PUT", path: `/meal-plan/${m.id}`, body: { ...to, eating_out, people, guests, ...(meal_id ? { meal_id } : { title }) } },
      {
        onSuccess: () => say(`${title} moved to ${format(to.day, { weekday: "long" })} ${to.slot}`),
        onSettled: () => setMoved({}), // only runs for the newest move
      },
    );
  };
  const check = usePlannedCheck();
  const waiting = plan.data?.filter((m) => m.to_shop && m.day >= today).length ?? 0;
  const turn = (days: number) => {
    shop.reset();
    setFirst(addDays(first, days));
  };
  return (
    <>
      <div className="step-head">
        <button className="button small" onClick={() => setFirst(thisWeek)}>Today</button>
        <Stepper unit="week" onStep={(by) => turn(by * 7)}><h2>{dayRange(first, last)}</h2></Stepper>
        {waiting > 0 && (
          <button
            className="button primary push" disabled={shop.isPending}
            onClick={() => shop.mutate({ method: "POST", path: "/meal-plan/shop", body: { first, last } })}
          >
            <ListPlus size={18} /> Add ingredients for {plural(waiting, "meal")}
          </button>
        )}
        {!waiting && shop.isSuccess && (
          <p className="push" role="status">On your list. <button className="button small" onClick={onShowList}>See groceries</button></p>
        )}
      </div>
      <ErrorText error={plan.error ?? shop.error ?? move.error} />
      {!!plan.data?.length && <p className="muted hint">{fingers ? "Press and hold a meal to move it. Tap it to change it." : "Drag a meal to move it. Click it to change it."}</p>}
      {first === thisWeek && today !== first && (
        <button className="button small earlier-button" aria-expanded={earlier} onClick={() => setEarlier(!earlier)}>
          {earlier ? "Hide earlier days" : "Show earlier days"}
        </button>
      )}
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={drop}>
        <div className={earlier ? "week earlier" : "week"}>
          {Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((day) => (
            <section
              key={day} className={`card${first === thisWeek && day < today ? " gone" : ""}`}
              aria-label={longDay(day)} aria-current={day === today ? "date" : undefined}
            >
              <h3>{format(day, { weekday: "short" })} <span className="number">{Number(day.slice(8))}</span></h3>
              {slots.map((s) => (
                <SlotBox key={s.id} day={day} slot={s.id}>
                  <header>
                    <small>{s.name}</small>
                    <button
                      className="icon-button" aria-label={`Add ${s.name.toLowerCase()} on ${longDay(day)}`}
                      onClick={() => setTarget({ day, slot: s.id })}
                    >
                      <Plus size={16} />
                    </button>
                  </header>
                  {planned.filter((m) => m.day === day && m.slot === s.id).map((m) => (
                    <PlannedCard key={m.id} meal={m} foods={check(m)} onTap={() => setTarget({ day, slot: s.id, entry: m })} />
                  ))}
                </SlotBox>
              ))}
            </section>
          ))}
        </div>
      </DndContext>
      {target && <PlanForm target={target} onClose={() => setTarget(null)} />}
    </>
  );
}

function SlotBox({ day, slot, children }: { day: string; slot: Slot; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${day} ${slot}`, data: { day, slot } });
  return <div ref={setNodeRef} className={isOver ? "slot over" : "slot"}>{children}</div>;
}

function PlannedCard({ meal, foods, onTap }: { meal: PlannedMeal; foods: string[]; onTap: () => void }) {
  const { listeners, setNodeRef, transform, isDragging } = useDraggable({ id: meal.id });
  return (
    <button
      ref={setNodeRef} className={`planned-meal${meal.eating_out ? " out" : ""}${isDragging ? " dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform) }} onClick={onTap} {...listeners}
    >
      {meal.title}{mealDetail(meal) && <small>{mealDetail(meal)}</small>}
      <MayHave foods={foods} />
    </button>
  );
}

type Kind = "home" | "out";

function PlanForm({ target, onClose }: { target: Target; onClose: () => void }) {
  const { entry } = target;
  const meals = useGet<Meal[]>("/meals");
  const [kind, setKind] = useState<Kind>(entry?.eating_out ? "out" : "home");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [day, setDay] = useState(target.day);
  const [slot, setSlot] = useState(target.slot);
  const [people, setPeople] = useState<number | null>(entry?.people ?? null); // null: not chosen yet
  const [guests, setGuests] = useState(entry?.guests ?? "");
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState(false);
  const save = useSave(onClose);
  const avoid = useAvoid();

  const typed = title.trim().toLowerCase();
  const meal = kind === "home" ? meals.data?.find((m) => m.name.toLowerCase() === typed) : undefined;
  const suggestions = meals.data?.filter((m) => m !== meal && (meal || m.name.toLowerCase().includes(typed))) ?? [];
  const submit = (chosen = meal) =>
    save.mutate({
      method: entry ? "PUT" : "POST",
      path: entry ? `/meal-plan/${entry.id}` : "/meal-plan",
      body: {
        day, slot, guests, eating_out: kind === "out", people: people || null,
        ...(chosen ? { meal_id: chosen.id } : { title }),
      },
    });

  if (creating)
    return <MealForm name={title.trim()} onClose={() => setCreating(false)} onSaved={(m) => { setCreating(false); submit(m); }} />;
  if (viewing && meal) return <Recipe meal={meal} people={people ?? meal.serves} onClose={() => setViewing(false)} />;
  return (
    <Dialog title={entry ? "Change meal" : "Plan a meal"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending || !meals.data} error={save.error ?? meals.error} onSubmit={() => submit()}
        extra={entry && (
          <button
            type="button" className="button danger" disabled={save.isPending}
            onClick={() => save.mutate({ method: "DELETE", path: `/meal-plan/${entry.id}` })}
          >
            Remove
          </button>
        )}
      >
        <Choice<Kind>
          legend="Where?" value={kind} onChange={setKind}
          options={[{ value: "home", label: "At home" }, { value: "out", label: "Eating out" }]}
        />
        <Field label={kind === "out" ? "Restaurant or place" : "What are you having?"}>
          <input required autoFocus maxLength={200} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        {kind === "home" && (
          <>
            {suggestions.length > 0 && (
              <div className="bubbles scroll" role="group" aria-label="Your recipes">
                {suggestions.map((m) => (
                  <button key={m.id} type="button" className="bubble" onClick={() => setTitle(m.name)}>{m.name}</button>
                ))}
              </div>
            )}
            {meal ? (
              <p className="row wrap">
                <span className="grow">
                  {entry?.shopped && entry.meal_id === meal.id
                    ? "Its ingredients are already on your grocery list."
                    : `From your recipes, with ${plural(meal.ingredients.length, "ingredient")}.`}
                </span>
                <button type="button" className="button small" onClick={() => setViewing(true)}>See recipe</button>
              </p>
            ) : typed && (
              <p className="row wrap">
                <span className="grow muted">Not in your recipes yet, so it won't add any groceries.</span>
                <button type="button" className="button small" onClick={() => setCreating(true)}>Add ingredients</button>
              </p>
            )}
          </>
        )}
        {typed && <MayHave foods={meal ? inMeal(meal, avoid) : mayHave(title, avoid)} />}
        <div className="pair">
          <Field label="For how many people?">
            <input
              type="number" min={1} max={50} value={people ?? meal?.serves ?? 1}
              onChange={(e) => setPeople(Number(e.target.value))} onFocus={(e) => e.target.select()}
            />
          </Field>
          <Field label="Who's joining?">
            <input maxLength={200} placeholder="Optional" value={guests} onChange={(e) => setGuests(e.target.value)} />
          </Field>
        </div>
        <div className="pair">
          <Field label="Day"><input type="date" required value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field label="Meal">
            <select value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
              {slots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        </div>
      </Form>
    </Dialog>
  );
}

/* ---------- Groceries ---------- */

function GroceryList() {
  const groceries = useGet<Groceries>("/groceries");
  const [only, setOnly] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [editing, setEditing] = useState<GroceryItem | null>(null);
  const [managing, setManaging] = useState(false);
  const add = useSave(() => {
    setName("");
    setQuantity("");
  });
  const clear = useSave();
  if (!groceries.data) return <ErrorText error={groceries.error} />;

  const { items, stores } = groceries.data;
  const store = stores.find((s) => s.id === only);
  // At one store, things she can get anywhere still show.
  const visible = items.filter((i) => !store || i.store_id === store.id || i.store_id === null);
  const toBuy = visible.filter((i) => !i.checked_at);
  const bought = visible.filter((i) => i.checked_at);
  const count = (id: number) => items.filter((i) => !i.checked_at && i.store_id === id).length;
  const groups = [...stores.map((s) => ({ id: s.id as number | null, name: s.name })), { id: null, name: "Any store" }]
    .map((g) => ({ ...g, items: toBuy.filter((i) => i.store_id === g.id) }))
    .filter((g) => g.items.length);
  return (
    <div className="grocery-page stack">
      <div className="store-bar">
        {stores.length > 0 && (
          <div className="tabs">
            <button aria-pressed={!store} onClick={() => setOnly(null)}>Everything</button>
            {stores.map((s) => (
              <button key={s.id} aria-pressed={store === s} onClick={() => setOnly(s.id)}>
                {s.name}{count(s.id) > 0 && ` ${count(s.id)}`}
              </button>
            ))}
          </div>
        )}
        <button className="button small" onClick={() => setManaging(true)}>
          <StoreIcon size={16} /> {stores.length ? "Stores" : "Add your stores"}
        </button>
      </div>
      <section className="card">
        <form
          className="add-item"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate({
              method: "POST", path: "/groceries/items",
              body: { name, quantity, ...(store && { store_id: store.id }) },
            });
          }}
        >
          <input
            required maxLength={200} aria-label="Add to the list" autoComplete="off"
            placeholder={store ? `Add for ${store.name}` : "Add to the list"} value={name} onChange={(e) => setName(e.target.value)}
          />
          <input
            maxLength={200} aria-label="Amount" autoComplete="off" placeholder="Amount"
            value={quantity} onChange={(e) => setQuantity(e.target.value)}
          />
          <button className="button primary" aria-label="Add item" disabled={add.isPending}><Plus size={18} /></button>
        </form>
        <ErrorText error={add.error ?? clear.error} />
        {!toBuy.length && <p className="muted">{bought.length ? "That's everything!" : "Nothing to buy. Add something above, or plan your week."}</p>}
        {groups.map((g) => (
          <div key={g.id} className="store-group">
            {stores.length > 0 && <h2>{g.name}</h2>}
            {[...new Set(g.items.map((i) => i.section))].map((section) => (
              <div key={section}>
                <h3>{section}</h3>
                <ul className="list">
                  {g.items.filter((i) => i.section === section).map((i) => <ItemRow key={i.id} item={i} onEdit={setEditing} />)}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </section>
      {bought.length > 0 && (
        <section className="card">
          <header className="card-head">
            <h2>In the cart</h2>
            <button
              className="button small" disabled={clear.isPending}
              onClick={() => clear.mutate({ method: "POST", path: "/groceries/clear-checked" })}
            >
              {store ? "Clear for all stores" : "Clear"}
            </button>
          </header>
          <ul className="list">{bought.map((i) => <ItemRow key={i.id} item={i} onEdit={setEditing} />)}</ul>
        </section>
      )}
      {editing && <ItemForm item={editing} groceries={groceries.data} onClose={() => setEditing(null)} />}
      {managing && <Stores stores={stores} onClose={() => setManaging(false)} />}
    </div>
  );
}

function ItemRow({ item, onEdit }: { item: GroceryItem; onEdit: (item: GroceryItem) => void }) {
  const save = useSave<GroceryItem>();
  const foods = mayHave(item.name, useAvoid());
  const checked = save.isPending ? !item.checked_at : !!item.checked_at;
  return (
    <li className="grocery">
      <label>
        <Check
          label={item.name} checked={checked} disabled={save.isPending}
          onChange={() => save.mutate({ method: "POST", path: `/groceries/items/${item.id}/check`, body: { checked: !item.checked_at } })}
        />
        <span><span className={checked ? "done" : ""}>{item.name}</span><MayHave foods={foods} /></span>
        <span className="muted">{item.quantity}</span>
      </label>
      <button className="icon-button" aria-label={`Change ${item.name}`} onClick={() => onEdit(item)}><Pencil size={15} /></button>
      <ErrorText error={save.error} />
    </li>
  );
}

function ItemForm({ item, groceries, onClose }: { item: GroceryItem; groceries: Groceries; onClose: () => void }) {
  const [form, setForm] = useState({ name: item.name, quantity: item.quantity, section: item.section, store_id: item.store_id });
  const save = useSave(onClose);
  const path = `/groceries/items/${item.id}`;
  return (
    <Dialog title="Change item" onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: "PUT", path, body: form })}
        extra={
          <button type="button" className="button danger" disabled={save.isPending} onClick={() => save.mutate({ method: "DELETE", path })}>
            Remove
          </button>
        }
      >
        <Field label="Name"><input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Amount"><input maxLength={200} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Field>
        <div className="pair">
          <Field label="Store">
            <select value={form.store_id ?? ""} onChange={(e) => setForm({ ...form, store_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Any store</option>
              {groceries.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Section">
            <select value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })}>
              {groceries.sections.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
        </div>
        <p className="muted">The board remembers the store and section for next time.</p>
      </Form>
    </Dialog>
  );
}

function Stores({ stores, onClose }: { stores: Store[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const add = useSave(() => setName(""));
  return (
    <Dialog title="Your stores" onClose={onClose}>
      <ul className="list">{stores.map((s) => <StoreRow key={s.id} store={s} />)}</ul>
      <Form submit="Add store" busy={add.isPending} error={add.error} onSubmit={() => add.mutate({ method: "POST", path: "/stores", body: { name } })}>
        <Field label="New store"><input required autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </Form>
    </Dialog>
  );
}

function StoreRow({ store }: { store: Store }) {
  const [name, setName] = useState(store.name);
  const save = useSave();
  const path = `/stores/${store.id}`;
  return (
    <li>
      <form className="row store-row" onSubmit={(e) => { e.preventDefault(); save.mutate({ method: "PUT", path, body: { name } }); }}>
        <input required maxLength={200} aria-label={`Name of ${store.name}`} value={name} onChange={(e) => setName(e.target.value)} />
        {name !== store.name && <button className="button small" disabled={save.isPending}>Rename</button>}
        <DeleteButton
          label="Remove" busy={save.isPending}
          onDelete={() => save.mutate({ method: "DELETE", path })}
        />
      </form>
      <ErrorText error={save.error} />
    </li>
  );
}

/* ---------- Recipes ---------- */

function Recipes() {
  const meals = useGet<Meal[]>("/meals");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<Meal | "new" | null>(null);
  const text = search.trim().toLowerCase();
  const shown = meals.data?.filter((m) => [m.name, ...m.ingredients.map((i) => i.name)].some((n) => n.toLowerCase().includes(text)));
  const meal = meals.data?.find((m) => m.id === open);
  const avoid = useAvoid();
  return (
    <>
      <div className="row wrap">
        {!!meals.data?.length && (
          <input className="search" type="search" aria-label="Search recipes" placeholder="Search by name or ingredient"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        <button className="button primary" onClick={() => setEditing("new")}><Plus size={18} /> Recipe</button>
      </div>
      <ErrorText error={meals.error} />
      {meals.data?.length === 0 && (
        <section className="card empty">
          <h2>Save the meals you make</h2>
          <p>Add the ingredients once, and planning a meal can fill in your grocery list.</p>
        </section>
      )}
      {text && !shown?.length && <p className="muted">No recipes match.</p>}
      <div className="trips">
        {shown?.map((m) => (
          <button key={m.id} className="card recipe-card" onClick={() => setOpen(m.id)}>
            <strong>{m.name}</strong>
            <span className="muted">Serves {m.serves} · {plural(m.ingredients.length, "ingredient")}</span>
            <small>{m.ingredients.map((i) => i.name).join(", ")}</small>
            <MayHave foods={inMeal(m, avoid)} />
          </button>
        ))}
      </div>
      {meal && !editing && <Recipe meal={meal} people={meal.serves} onClose={() => setOpen(null)} onEdit={() => setEditing(meal)} />}
      {editing && (
        <MealForm meal={editing === "new" ? undefined : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setOpen(null); }} />
      )}
    </>
  );
}

function Recipe(props: { meal: Meal; people: number; onClose: () => void; onEdit?: () => void }) {
  const { meal, people } = props;
  const avoid = useAvoid();
  return (
    <Dialog title={meal.name} onClose={props.onClose}>
      <div className="stack recipe">
        <p className="muted">
          Serves {meal.serves}.{people !== meal.serves && ` Planned for ${people}: the grocery list adjusts the amounts, but the recipe below is for ${meal.serves}.`}
        </p>
        <MayHave foods={inMeal(meal, avoid)} />
        <h3>Ingredients</h3>
        {meal.ingredients.length ? (
          <ul className="list">
            {meal.ingredients.map((i, n) => <li key={n} className="row"><span className="grow">{i.name}<MayHave foods={mayHave(i.name, avoid)} /></span><span className="muted">{i.quantity}</span></li>)}
          </ul>
        ) : <p className="muted">None yet.</p>}
        {meal.steps && <><h3>Steps</h3><p className="notes-text">{meal.steps}</p></>}
        {meal.notes && <><h3>Notes</h3><p className="notes-text">{meal.notes}</p></>}
        {props.onEdit && <div className="form-actions"><button className="button" onClick={props.onEdit}><Pencil size={16} /> Edit</button></div>}
      </div>
    </Dialog>
  );
}

const blankRow = { name: "", quantity: "" };

function MealForm(props: { meal?: Meal; name?: string; onClose: () => void; onSaved: (meal: Meal) => void }) {
  const { meal } = props;
  const [form, setForm] = useState({
    name: meal?.name ?? props.name ?? "", serves: meal?.serves ?? 1, steps: meal?.steps ?? "", notes: meal?.notes ?? "",
  });
  const [rows, setRows] = useState([...(meal?.ingredients ?? []), blankRow]);
  const save = useSave<Meal>((saved) => props.onSaved(saved));
  const setRow = (n: number, change: Partial<typeof blankRow>) => {
    const next = rows.map((r, i) => (i === n ? { ...r, ...change } : r));
    // There is always an empty line at the end to type the next ingredient in.
    setRows(next[next.length - 1].name ? [...next, blankRow] : next);
  };
  return (
    <Dialog title={meal ? "Edit recipe" : "New recipe"} onClose={props.onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() =>
          save.mutate({
            method: meal ? "PUT" : "POST", path: meal ? `/meals/${meal.id}` : "/meals",
            body: { ...form, ingredients: rows.filter((r) => r.name.trim()) },
          })
        }
        extra={meal && (
          <DeleteButton busy={save.isPending}
            onDelete={() => save.mutate({ method: "DELETE", path: `/meals/${meal.id}` })} />
        )}
      >
        <div className="name-serves">
          <Field label="Name"><input required autoFocus={!props.name} maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Serves">
            <input type="number" required min={1} max={50} value={form.serves || ""} onChange={(e) => setForm({ ...form, serves: Number(e.target.value) })} />
          </Field>
        </div>
        <fieldset>
          <legend>Ingredients</legend>
          {rows.map((r, n) => (
            <div key={n} className="ingredient">
              <input aria-label={`Ingredient ${n + 1}`} maxLength={200} placeholder={n === rows.length - 1 ? "Add an ingredient" : ""}
                required={!!r.quantity} value={r.name} onChange={(e) => setRow(n, { name: e.target.value })} />
              <input aria-label={`Amount ${n + 1}`} maxLength={200} placeholder="1 lb" value={r.quantity} onChange={(e) => setRow(n, { quantity: e.target.value })} />
              <button type="button" className="icon-button" aria-label={`Remove ingredient ${n + 1}`} disabled={n === rows.length - 1}
                onClick={() => setRows(rows.filter((_, i) => i !== n))}><X size={16} /></button>
            </div>
          ))}
        </fieldset>
        <Field label="Steps"><textarea rows={5} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} /></Field>
        <Field label="Notes"><textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}
