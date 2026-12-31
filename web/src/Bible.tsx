import { BookOpen, ChevronDown, ChevronRight, ChevronUp, ExternalLink, Flame, ListOrdered, Pencil, Plus, Settings2, X } from "lucide-react";
import { Fragment, type ReactNode, useRef, useState } from "react";
import { type BibleBook, type Minutes, type Note, type Plan, type PlanDetail, type PlanPreview, type Reading, useGet, usePreview, useSave } from "./api";
import { addDays, format, shortDay } from "./dates";
import { Buddy, BuddyAtCross } from "./Buddy";
import { Check, Choice, DeleteButton, Dialog, ErrorText, Field, Form, Ring } from "./ui";

/** The usual way to divide the Protestant Bible, in order, with how many books each part has. */
const PARTS = [
  { testament: "Old Testament", groups: [["Law", 5], ["History", 12], ["Poetry and Wisdom", 5], ["Major Prophets", 5], ["Minor Prophets", 12]] },
  { testament: "New Testament", groups: [["Gospels and Acts", 5], ["Paul's Letters", 13], ["General Letters and Revelation", 9]] },
] as const;

/** Every part of the Bible with the books in it that are wanted; parts without any are left out. */
function useParts(wanted: string[]) {
  const all = useGet<BibleBook[]>("/bible/books").data ?? [];
  let from = 0;
  return PARTS.map(({ testament, groups }) => ({
    testament,
    groups: groups.map(([name, count]) => ({ name, books: all.slice(from, (from += count)).map((b) => b.name).filter((b) => wanted.includes(b)) }))
      .filter((g) => g.books.length),
  })).filter((t) => t.groups.length);
}

/** The ESV is copyrighted, so chapters open on Crossway's own site. */
const esvLink = (book: string, chapter: number) =>
  `https://www.esv.org/${book.replaceAll(" ", "+")}+${chapter}/`;

/** Several chapters on one ESV.org page: "Genesis 49-50;Exodus 1". */
function esvLinkAll(readings: Reading[]) {
  const runs: { book: string; from: number; to: number }[] = [];
  for (const { book, chapter } of readings) {
    const last = runs[runs.length - 1];
    if (last?.book === book && last.to === chapter - 1) last.to = chapter;
    else runs.push({ book, from: chapter, to: chapter });
  }
  return `https://www.esv.org/${runs.map((r) => `${r.book.replaceAll(" ", "+")}+${r.from}${r.to > r.from ? `-${r.to}` : ""}`).join(";")}/`;
}

const length = (minutes: number) =>
  minutes < 90 ? `about ${plural(minutes, "minute")}` : `about ${plural(Math.round(minutes / 60), "hour")}`;

/** Reading time is what keeps days fair: chapters run from two verses to 176. */
const aDay = ({ typical, low, high }: Minutes) =>
  low === high ? `About ${plural(typical, "minute")} a day` : `About ${plural(typical, "minute")} a day, from ${low} to ${high}`;

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

function ReadingRow({ planId, reading, when }: { planId: number; reading: Reading; when?: string }) {
  const save = useSave();
  const name = `${reading.book} ${reading.chapter}`;
  const read = save.isPending ? !reading.read_on : !!reading.read_on;
  return (
    <li className="reading">
      <Check
        label={`${name} read`} checked={read} disabled={save.isPending}
        onChange={() =>
          save.mutate({
            method: "POST", path: `/bible/plans/${planId}/mark`,
            body: { reading_ids: [reading.id], read: !reading.read_on },
          })
        }
      />
      <span className={read ? "done" : ""}>{name}{when && <small>{when}</small>}</span>
      <a href={esvLink(reading.book, reading.chapter)} target="_blank" rel="noreferrer" aria-label={`Read ${name} in the ESV`}>
        ESV <ExternalLink size={13} aria-hidden />
      </a>
      <ErrorText error={save.error} />
    </li>
  );
}

/** Today's chapters, or simply the next one when nothing is scheduled for today. */
export function ReadingList({ plan, today }: { plan: Plan; today: string }) {
  if (plan.finished) return <p>Finished! {plural(plan.chapters_total, "chapter")} read.</p>;
  const { readings } = plan.today;
  if (readings.length)
    return <ul className="list">{readings.map((r) => <ReadingRow key={r.id} planId={plan.id} reading={r} />)}</ul>;
  return (
    <>
      <p className="muted">
        {plan.start_date > today ? `Starts ${shortDay(plan.start_date)}. First up:` : "Next up:"}
      </p>
      <ul className="list">{plan.next && <ReadingRow planId={plan.id} reading={plan.next} />}</ul>
    </>
  );
}

export function BiblePage({ today }: { today: string }) {
  const plans = useGet<Plan[]>("/bible/plans");
  const archived = useGet<Plan[]>("/bible/plans?archived=true");
  const [chosen, setChosen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const restore = useSave();
  const plan = plans.data?.find((p) => p.id === chosen) ?? plans.data?.[0];

  return (
    <>
      <header className="page-head">
        <h1>Bible</h1>
        <BuddyAtCross />
        {plans.data && plans.data.length > 1 && (
          <div className="tabs">
            {plans.data.map((p) => (
              <button key={p.id} aria-pressed={p.id === plan?.id} onClick={() => setChosen(p.id)}>{p.name}</button>
            ))}
          </div>
        )}
        <button className="button primary push" onClick={() => setCreating(true)}><Plus size={18} /> New plan</button>
      </header>
      <ErrorText error={plans.error} />
      {plan && (
        <PlanView key={plan.id} planId={plan.id} today={today}>
          <Notes defaultBook={plan.next?.book} defaultChapter={plan.next?.chapter} />
        </PlanView>
      )}
      {plans.data?.length === 0 && (
        <section className="card empty">
          <h2>How would you like to read?</h2>
          <p>Go through the whole Bible in a year, or study one book at your own pace. You can do both.</p>
          <button className="button primary" onClick={() => setCreating(true)}>Start a plan</button>
        </section>
      )}
      {plans.data && !plan && <Notes />}
      {!!archived.data?.length && (
        <details className="card">
          <summary>Put away plans ({archived.data.length})</summary>
          <ul className="list">
            {archived.data.map((p) => (
              <li key={p.id} className="row">
                <span className="grow">{p.name} · {p.percent}%</span>
                <button
                  className="button small" disabled={restore.isPending}
                  onClick={() => restore.mutate({ method: "PATCH", path: `/bible/plans/${p.id}`, body: { archived: false } })}
                >
                  Bring back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {creating && <NewPlan today={today} onClose={() => setCreating(false)} onCreated={setChosen} />}
    </>
  );
}

function PlanView({ planId, today, children }: { planId: number; today: string; children: ReactNode }) {
  const { data: plan, error } = useGet<PlanDetail>(`/bible/plans/${planId}`);
  const [editing, setEditing] = useState(false);
  const save = useSave();
  if (!plan) return <ErrorText error={error} />;

  const overdue = plan.readings.filter((r) => !r.read_on && r.day && r.day < today);
  const unreadToday = plan.today.readings.filter((r) => !r.read_on);
  const canCatchUp = overdue.length > 0 && plan.end_date! >= today;
  return (
    <>
      <section className="card progress-card">
        <Ring share={plan.percent / 100} text={`${plan.percent}%`} label={`${plan.percent}% read`} />
        <div className="grow">
          <h2>{plan.name}</h2>
          <p>{plan.chapters_read.toLocaleString()} of {plural(plan.chapters_total, "chapter")}</p>
          <p className="muted">
            {plan.start_date > today && `Starts ${shortDay(plan.start_date)}. `}
            {plan.end_date
              ? `Finishes ${format(plan.end_date, { month: "long", day: "numeric", year: "numeric" })}.`
              : "At your own pace."}
          </p>
          {plan.daily_minutes && !plan.finished && <p className="muted">{aDay(plan.daily_minutes)}</p>}
        </div>
        <div className="streak">
          <Flame aria-hidden /> <strong>{plan.current_streak}</strong>
          <span>day streak<small>Best: {plan.longest_streak}</small></span>
        </div>
        <button className="icon-button" aria-label="Plan options" onClick={() => setEditing(true)}><Settings2 size={20} /></button>
      </section>
      <div className="bible-grid">
        <div className="stack">
          <section className="card">
            <header className="card-head">
              <h2>{plan.today.readings.length ? "Today" : "Reading"}</h2>
              {plan.today.minutes && <span className="muted">About {plan.today.minutes} min</span>}
              {unreadToday.length > 1 && (
                <button
                  className="button small" disabled={save.isPending}
                  onClick={() =>
                    save.mutate({
                      method: "POST", path: `/bible/plans/${planId}/mark`,
                      body: { reading_ids: unreadToday.map((r) => r.id) },
                    })
                  }
                >
                  Mark all read
                </button>
              )}
            </header>
            {unreadToday.length > 0 && (
              <a className="button primary read-today" href={esvLinkAll(unreadToday)} target="_blank" rel="noreferrer">
                <BookOpen size={18} aria-hidden /> Read today's {unreadToday.length === 1 ? "chapter" : "chapters"} <ExternalLink size={14} aria-hidden />
              </a>
            )}
            <ReadingList plan={plan} today={today} />
            {overdue.length > 0 && (
              <div className="overdue">
                <p><strong>{plural(overdue.length, "chapter")} to catch up on</strong></p>
                {canCatchUp && plan.catch_up_minutes && <p>Spread out, a day would take about {plural(plan.catch_up_minutes, "minute")}.</p>}
                <div className="row wrap">
                  {canCatchUp ? (
                    <button
                      className="button small" disabled={save.isPending}
                      onClick={() => save.mutate({ method: "POST", path: `/bible/plans/${planId}/reschedule`, body: {} })}
                    >
                      Spread over the days left
                    </button>
                  ) : (
                    <button className="button small" onClick={() => setEditing(true)}>Set a new finish date</button>
                  )}
                </div>
                <details>
                  <summary>Show them</summary>
                  <ul className="list">
                    {overdue.map((r) => <ReadingRow key={r.id} planId={planId} reading={r} when={shortDay(r.day!)} />)}
                  </ul>
                </details>
              </div>
            )}
            <ErrorText error={save.error} />
          </section>
          {children}
        </div>
        {!plan.finished && <ReadingOrder key={plan.id} plan={plan} />}
      </div>
      <Chapters plan={plan} />
      {editing && <EditPlan plan={plan} today={today} onClose={() => setEditing(false)} />}
    </>
  );
}

/* ---------- The order the books are read in ---------- */

function ReadingOrder({ plan }: { plan: PlanDetail }) {
  const [choosing, setChoosing] = useState(false);
  // What she just chose shows at once. Saves go one at a time, always with the newest order, so quick taps never pile up.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const waiting = useRef<string[] | null>(null);
  const saving = useRef(false);
  const save = useSave();
  const picked = chosen ?? plan.picked;
  const left = [...new Set(plan.readings.filter((r) => !r.read_on).map((r) => r.book))];

  if (plan.reading_order === "mixed")
    return (
      <section className="card">
        <h2>Your reading order</h2>
        <p className="muted">
          This plan reads the Old and New Testaments side by side, so the order is set. To pick your own order,
          start a plan with “I'll choose as I go”.
        </p>
      </section>
    );

  const apply = async (books: string[]) => {
    setChosen(books);
    waiting.current = books;
    if (saving.current) return;
    saving.current = true;
    try {
      while (waiting.current) {
        const next: string[] = waiting.current;
        waiting.current = null;
        await save.mutateAsync({ method: "PUT", path: `/bible/plans/${plan.id}/order`, body: { books: next } });
      }
    } catch {
      waiting.current = null; // the list goes back to what is saved, with the reason under it
    }
    saving.current = false;
    setChosen(null);
  };
  const place = (from: number, to: number) => {
    const books = picked.filter((_, i) => i !== from);
    books.splice(to, 0, picked[from]);
    apply(books);
  };
  const rest = left.filter((b) => !picked.includes(b));
  return (
    <section className="card">
      <header className="card-head">
        <h2>Your reading order</h2>
        <span className="muted" role="status">{chosen ? "Saving…" : save.isSuccess ? "Saved" : ""}</span>
        <button className="button small" onClick={() => setChoosing(true)}><ListOrdered size={16} aria-hidden /> Choose books</button>
      </header>
      {picked.length > 0 && (
        <ol className="reading-order">
          {picked.map((book, i) => (
            <li key={book}>
              <select aria-label={`Place for ${book}`} value={i} onChange={(e) => place(i, Number(e.target.value))}>
                {picked.map((_, n) => <option key={n} value={n}>{n + 1}</option>)}
              </select>
              <span>{book}{book === plan.started && <small>Reading now</small>}</span>
              <button className="icon-button" aria-label={`Move ${book} earlier`} disabled={i === 0} onClick={() => place(i, i - 1)}><ChevronUp size={20} /></button>
              <button className="icon-button" aria-label={`Move ${book} later`} disabled={i === picked.length - 1} onClick={() => place(i, i + 1)}><ChevronDown size={20} /></button>
              <button className="icon-button" aria-label={`Take ${book} off the list`} disabled={book === plan.started} onClick={() => apply(picked.filter((b) => b !== book))}><X size={18} /></button>
            </li>
          ))}
        </ol>
      )}
      {rest.length > 0 && (
        <p className="muted">
          {picked.length ? "Then" : "Nothing picked yet, so it's"} {rest.slice(0, 3).join(", ")}
          {rest.length > 3 && ` and ${rest.length - 3} more`}{rest.length > 1 && ", in Bible order"}.
        </p>
      )}
      {plan.kind === "year" && <p className="muted">Each day stays about the same length when the order changes.</p>}
      <ErrorText error={save.error} />
      {choosing && (
        <Dialog title="Choose your reading order" onClose={() => setChoosing(false)}>
          <p className="muted">Tap books in the order you want to read them. Tap one again to take it off. Books you don't pick follow in Bible order.</p>
          <BookPicker books={left} picked={picked} started={plan.started} onChange={apply} />
          <ErrorText error={save.error} />
          <div className="form-actions">
            <span className="muted" role="status">{chosen ? "Saving…" : save.isSuccess ? "Saved" : ""}</span>
            <button className="button primary" onClick={() => setChoosing(false)}>Done</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** Books keep their places while she taps; each picked one shows its number. */
function BookPicker(props: { books: string[]; picked: string[]; started?: string | null; onChange: (books: string[]) => void }) {
  const { picked } = props;
  return (
    <div className="book-picker">
      {useParts(props.books).map(({ testament, groups }) => (
        <section key={testament} aria-label={testament}>
          <h3>{testament}</h3>
          {groups.map((group) => (
            <div key={group.name} role="group" aria-label={group.name}>
              <h4>{group.name}</h4>
              <div>
                {group.books.map((book) => {
                  const at = picked.indexOf(book);
                  return (
                    <button
                      key={book} type="button" aria-pressed={at >= 0} disabled={book === props.started}
                      onClick={() => props.onChange(at >= 0 ? picked.filter((b) => b !== book) : [...picked, book])}
                    >
                      <b>{at >= 0 && at + 1}</b>{book}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/* ---------- Every chapter ---------- */

function Chapters({ plan }: { plan: PlanDetail }) {
  const save = useSave();
  const [open, setOpen] = useState<string[]>([]);
  const books = groupByBook(plan.readings);
  const parts = useParts([...books.keys()]);
  const readingsOf = (names: string[]) => names.flatMap((b) => books.get(b)!);
  const count = (readings: Reading[]) => `${readings.filter((r) => r.read_on).length.toLocaleString()} of ${plural(readings.length, "chapter")}`;
  return (
    <section className="card">
      <h2>All chapters</h2>
      <p className="muted">Open a part of the Bible, then a book, and tap chapters to mark them read or unread.</p>
      <ErrorText error={save.error} />
      {parts.map(({ testament, groups }) => (
        <section key={testament} className="testament" aria-label={testament}>
          <header><h3>{testament}</h3><small>{count(readingsOf(groups.flatMap((g) => g.books)))}</small></header>
          {groups.map((group) => (
            <details key={group.name} className="bible-part" open={!!plan.next && group.books.includes(plan.next.book)}>
              <summary><span>{group.name}</span><small>{count(readingsOf(group.books))}</small></summary>
              <div className="book-list">
                {group.books.map((book) => {
                  const readings = books.get(book)!;
                  const read = readings.filter((r) => r.read_on).length;
                  const shown = open.includes(book);
                  return (
                    <Fragment key={book}>
                      <button className="book-tile" aria-expanded={shown} onClick={() => setOpen(shown ? open.filter((b) => b !== book) : [...open, book])}>
                        <ChevronRight size={18} aria-hidden />
                        <span>{book}</span>
                        <small>{read === readings.length ? "Done" : `${read}/${readings.length}`}</small>
                        <progress max={readings.length} value={read} aria-hidden />
                      </button>
                      {shown && (
                        <section className="book-chapters" aria-label={`${book} chapters`}>
                          <h4>{book}</h4>
                          <div className="chapters">
                            {readings.map((r) => (
                              <button
                                key={r.id} aria-pressed={!!r.read_on} aria-label={`${book} ${r.chapter}`} disabled={save.isPending}
                                onClick={() =>
                                  save.mutate({
                                    method: "POST", path: `/bible/plans/${plan.id}/mark`,
                                    body: { reading_ids: [r.id], read: !r.read_on },
                                  })
                                }
                              >
                                {r.chapter}
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </details>
          ))}
        </section>
      ))}
    </section>
  );
}

function groupByBook(readings: Reading[]) {
  const books = new Map<string, Reading[]>();
  for (const r of readings) books.set(r.book, [...(books.get(r.book) ?? []), r]);
  return books;
}

/* ---------- Creating and editing plans ---------- */

type Style = "custom" | "canonical" | "mixed" | "book";

export function NewPlan(props: { today: string; onClose: () => void; onCreated: (id: number) => void }) {
  const books = useGet<BibleBook[]>("/bible/books");
  const [style, setStyle] = useState<Style>("custom");
  const [start, setStart] = useState(props.today);
  const [picked, setPicked] = useState<string[]>([]);
  const [pace, setPace] = useState("");
  const save = useSave<Plan>((plan) => {
    props.onCreated(plan.id);
    props.onClose();
  });
  const plan = style === "book"
    ? { path: "/bible/plans/book", body: { books: picked, start_date: start, chapters_per_day: pace ? Number(pace) : null } }
    : { path: "/bible/plans/year", body: { start_date: start, reading_order: style, first_books: style === "custom" ? picked : [] } };
  const preview = usePreview<PlanPreview>(`${plan.path}/preview`, plan.body, !!start && (style !== "book" || picked.length > 0));
  const picks = style === "custom" || style === "book";
  const submit = () => save.mutate({ method: "POST", ...plan });
  return (
    <Dialog title="New reading plan" onClose={props.onClose}>
      <Form submit="Start plan" busy={save.isPending || (style === "book" && !picked.length)} error={save.error} onSubmit={submit}>
        <Choice<Style>
          legend="What would you like to read?"
          value={style}
          onChange={setStyle}
          options={[
            { value: "custom", label: "Bible in a year, I'll choose as I go", hint: "Pick which book comes next, any time" },
            { value: "canonical", label: "Bible in a year, Genesis to Revelation", hint: "You can still rearrange it later" },
            { value: "mixed", label: "Bible in a year, Old and New Testament together", hint: "Old Testament daily, New Testament about 5 days a week" },
            { value: "book", label: "Study a book", hint: "One book or a few. A good way to begin" },
          ]}
        />
        {style === "book" && (
          <fieldset>
            <legend>New to it? Good places to begin</legend>
            <div className="bubbles">
              {["John", "Mark", "Psalms", "Ruth"].map((book) => (
                <button key={book} type="button" className="bubble" aria-pressed={picked.length === 1 && picked[0] === book} onClick={() => { setPicked([book]); setPace("1"); }}>{book}, a chapter a day</button>
              ))}
            </div>
          </fieldset>
        )}
        {picks && (
          <fieldset>
            <legend>{style === "book" ? "Which books?" : "Start with (optional)"}</legend>
            <p className="muted">Tap in the order you want to read them.</p>
            <BookPicker books={books.data?.map((b) => b.name) ?? []} picked={picked} onChange={setPicked} />
          </fieldset>
        )}
        <div className="pair">
          <Field label="Start on">
            <input type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          {style === "book" && (
            <Field label="Chapters a day" hint="Leave empty for your own pace">
              <input type="number" min={1} max={50} value={pace} onChange={(e) => setPace(e.target.value)} />
            </Field>
          )}
        </div>
        {preview.data && (style !== "book" || picked.length > 0) && (
          <div className="plan-preview" role="status">
            {preview.data.daily_minutes && <strong>{aDay(preview.data.daily_minutes)}</strong>}
            <p>
              {plural(preview.data.chapters, "chapter")}
              {preview.data.end_date
                ? `, finishing ${format(preview.data.end_date, { month: "long", day: "numeric", year: "numeric" })}`
                : `, ${length(preview.data.total_minutes)} of reading in all`}.
            </p>
          </div>
        )}
        <ErrorText error={preview.error} />
      </Form>
    </Dialog>
  );
}

function EditPlan({ plan, today, onClose }: { plan: Plan; today: string; onClose: () => void }) {
  const [name, setName] = useState(plan.name);
  const earliest = plan.start_date > today ? plan.start_date : today;
  const [end, setEnd] = useState(plan.end_date && plan.end_date >= earliest ? plan.end_date : addDays(earliest, 30));
  const save = useSave(onClose);
  const path = `/bible/plans/${plan.id}`;
  return (
    <Dialog title="Plan options" onClose={onClose}>
      <Form submit="Save name" busy={save.isPending} onSubmit={() => save.mutate({ method: "PATCH", path, body: { name } })}>
        <Field label="Name"><input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </Form>
      {!plan.finished && (
        <Form
          submit="Reschedule" busy={save.isPending}
          onSubmit={() => save.mutate({ method: "POST", path: `${path}/reschedule`, body: { end_date: end } })}
        >
          <Field label="Finish by" hint="Spreads the chapters you haven't read evenly up to this date">
            <input type="date" required min={earliest} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </Form>
      )}
      <ErrorText error={save.error} />
      <div className="form-actions">
        <DeleteButton
          label="Delete plan" busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })}
        />
        <button className="button" disabled={save.isPending} onClick={() => save.mutate({ method: "PATCH", path, body: { archived: true } })}>
          Put away for now
        </button>
      </div>
    </Dialog>
  );
}

/* ---------- Notes ---------- */

function Notes({ defaultBook, defaultChapter }: { defaultBook?: string; defaultChapter?: number }) {
  const notes = useGet<Note[]>("/bible/notes");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Partial<Note> | null>(null);
  const books = [...new Set(notes.data?.map((n) => n.book))];
  const shown = notes.data?.filter((n) => !filter || n.book === filter) ?? [];
  return (
    <section className="card">
      <header className="card-head">
        <h2>Notes</h2>
        {books.length > 1 && (
          <select aria-label="Show notes for" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All books</option>
            {books.map((b) => <option key={b}>{b}</option>)}
          </select>
        )}
        <button className="button small" onClick={() => setEditing({ book: defaultBook ?? "Genesis", chapter: defaultChapter ?? null })}>
          <Plus size={16} /> Note
        </button>
      </header>
      <ErrorText error={notes.error} />
      {notes.data?.length === 0 && <p className="muted">Jot down what stands out as you read.</p>}
      <div className="notes">
        {shown.map((n) => (
          <article key={n.id}>
            <header>
              <strong>{n.book} {n.chapter}</strong>
              <button className="icon-button" aria-label={`Edit note on ${n.book} ${n.chapter ?? ""}`} onClick={() => setEditing(n)}>
                <Pencil size={15} />
              </button>
            </header>
            <p>{n.body}</p>
          </article>
        ))}
      </div>
      <Buddy night className="corner" />
      {editing && <NoteForm note={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function NoteForm({ note, onClose }: { note: Partial<Note>; onClose: () => void }) {
  const books = useGet<BibleBook[]>("/bible/books");
  const [book, setBook] = useState(note.book!);
  const [chapter, setChapter] = useState(note.chapter?.toString() ?? "");
  const [body, setBody] = useState(note.body ?? "");
  const save = useSave(onClose);
  const count = books.data?.find((b) => b.name === book)?.chapters ?? 0;
  return (
    <Dialog title={note.id ? "Edit note" : "New note"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() =>
          save.mutate({
            method: note.id ? "PUT" : "POST", path: note.id ? `/bible/notes/${note.id}` : "/bible/notes",
            body: { book, chapter: chapter ? Number(chapter) : null, body },
          })
        }
        extra={note.id && (
          <DeleteButton busy={save.isPending}
            onDelete={() => save.mutate({ method: "DELETE", path: `/bible/notes/${note.id}` })} />
        )}
      >
        <div className="pair">
          <Field label="Book">
            <select value={book} onChange={(e) => { setBook(e.target.value); setChapter(""); }}>
              {books.data?.map((b) => <option key={b.name}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Chapter">
            <select value={chapter} onChange={(e) => setChapter(e.target.value)}>
              <option value="">Whole book</option>
              {Array.from({ length: count }, (_, i) => <option key={i}>{i + 1}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Note"><textarea required autoFocus rows={7} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      </Form>
    </Dialog>
  );
}
