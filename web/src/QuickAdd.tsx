import { BookPlus, CalendarPlus, ListPlus, Luggage, NotebookPen, Plus, ShoppingBasket } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { type Groceries, useGet, useSave } from "./api";
import { BookForm } from "./Books";
import { EventForm, blank } from "./Calendar";
import { useTabs } from "./tabs";
import { say } from "./toast";
import { Dialog, DuePicker, Field, Form, RemindPicker } from "./ui";

const TripForm = lazy(() => import("./Travel").then((m) => ({ default: m.TripForm })));

const kinds = [
  { id: "event", name: "Event", icon: CalendarPlus, tabs: ["calendar"] },
  { id: "todo", name: "To-do", icon: ListPlus, tabs: ["daily", "planner"] },
  { id: "grocery", name: "Grocery item", icon: ShoppingBasket, tabs: ["meals"] },
  { id: "book", name: "Book", icon: BookPlus, tabs: ["books"] },
  { id: "trip", name: "Trip", icon: Luggage, tabs: ["travel"] },
  { id: "note", name: "Note for today", icon: NotebookPen, tabs: ["daily"] },
] as const;

/** One button, the same on every page, for adding whatever just came to mind. */
export function QuickAdd({ today }: { today: string }) {
  const [open, setOpen] = useState<"choose" | (typeof kinds)[number]["id"] | null>(null);
  const close = () => setOpen(null);
  const on = useTabs();
  const offered = kinds.filter((k) => k.tabs.some(on));
  if (!offered.length) return null;
  return (
    <>
      <button className="quick-add" aria-haspopup="dialog" onClick={() => setOpen("choose")}>
        <Plus size={22} aria-hidden /> <span>Add</span>
      </button>
      {open === "choose" && (
        <Dialog title="Add" onClose={close}>
          <div className="more-links">
            {offered.map(({ id, name, icon: Icon }) => (
              <button key={id} onClick={() => setOpen(id)}><Icon size={22} aria-hidden /> {name}</button>
            ))}
          </div>
        </Dialog>
      )}
      {open === "event" && <EventForm title="New event" initial={blank(today)} onClose={close} onSaved={() => say("Event added")} />}
      {open === "todo" && <TodoAdd today={today} onClose={close} />}
      {open === "grocery" && <GroceryAdd onClose={close} />}
      {open === "trip" && (
        <Suspense fallback={null}><TripForm today={today} onClose={close} onSaved={() => say("Trip added")} /></Suspense>
      )}
      {open === "book" && <BookForm today={today} onClose={close} onSaved={() => say("Book added")} />}
      {open === "note" && <NoteAdd today={today} onClose={close} />}
    </>
  );
}

function TodoAdd({ today, onClose }: { today: string; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [remind, setRemind] = useState("");
  const save = useSave(() => { say("To-do added"); onClose(); });
  return (
    <Dialog title="New to-do" onClose={onClose}>
      <Form submit="Add to-do" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: "POST", path: "/todos", body: { title, due: due || null, remind_at: remind || null } })}>
        <Field label="What"><input required autoFocus maxLength={200} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="field"><span>Due (optional)</span><DuePicker today={today} value={due} onChange={setDue} /></div>
        <div className="field"><span>Remind me (optional)</span><RemindPicker day={due || today} value={remind} onChange={setRemind} /></div>
      </Form>
    </Dialog>
  );
}

/** Stays open, since groceries usually come to mind several at a time. */
function GroceryAdd({ onClose }: { onClose: () => void }) {
  const stores = useGet<Groceries>("/groceries").data?.stores ?? [];
  const [form, setForm] = useState({ name: "", quantity: "", store: "" });
  const [added, setAdded] = useState<string[]>([]);
  const first = useRef<HTMLInputElement>(null);
  const save = useSave<{ name: string }>((item) => {
    setAdded((names) => [...names, item.name]);
    setForm((f) => ({ ...f, name: "", quantity: "" }));
    first.current?.focus();
  });
  return (
    <Dialog title="Add groceries" onClose={onClose}>
      <Form
        submit="Add item" busy={save.isPending} error={save.error}
        extra={added.length > 0 && <button type="button" className="button" onClick={onClose}>Done</button>}
        onSubmit={() => save.mutate({
          method: "POST", path: "/groceries/items",
          // Left out unless chosen, so the board can use the store it remembers for this item.
          body: { name: form.name, quantity: form.quantity, ...(form.store && { store_id: Number(form.store) }) },
        })}
      >
        <Field label="Item"><input ref={first} required autoFocus maxLength={200} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <div className="pair">
          <Field label="Amount (optional)"><input maxLength={200} autoComplete="off" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Field>
          {stores.length > 0 && (
            <Field label="Store">
              <select value={form.store} onChange={(e) => setForm({ ...form, store: e.target.value })}>
                <option value="">Usual store</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <p className="muted" role="status">{added.length > 0 && `Added ${added.join(", ")}`}</p>
      </Form>
    </Dialog>
  );
}

function NoteAdd({ today, onClose }: { today: string; onClose: () => void }) {
  const [text, setText] = useState("");
  const save = useSave(() => { say("Added to today's note"); onClose(); });
  return (
    <Dialog title="Note for today" onClose={onClose}>
      <Form submit="Add note" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: "POST", path: `/daily/${today}/note`, body: { text } })}>
        <Field label="Note" hint="Goes under anything already in today's note on Daily">
          <textarea required autoFocus rows={5} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </Form>
    </Dialog>
  );
}
