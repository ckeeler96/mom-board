import { BookOpenText, Pencil, Plus, Search, Star, WifiOff } from "lucide-react";
import { useState } from "react";
import { type Book, type Books, type BookStatus, type FoundBook, useGet, useSave } from "./api";
import { format, toDate } from "./dates";
import { Buddy } from "./Buddy";
import { custom } from "./custom";
import { Centerpiece, useCelebration } from "./Extras";
import { Choice, DeleteButton, Dialog, ErrorText, Field, Form, Ring, Stepper } from "./ui";

/** While covers are on their way, or waiting for the internet, keep asking how it's going. */
const useBooks = () => useGet<Books>("/books", {
  refetchInterval: (query) => {
    const lookup = query.state.data?.lookup;
    return lookup?.checking ? 1500 : lookup?.waiting ? 10_000 : false;
  },
});
const plural = (n: number) => `${n} ${n === 1 ? "book" : "books"}`;
const finishedIn = (books: Book[], year: number) => books.filter((b) => b.finished_on?.startsWith(String(year)));

/** Ahead or behind, if the goal's books were spread evenly over the year. */
function pace(done: number, goal: number, year: number, today: string) {
  if (done >= goal) return done > goal ? `Goal reached, and ${done - goal} more!` : "You reached your goal!";
  const left = `${plural(goal - done)} to go`;
  if (!today.startsWith(String(year))) return left;
  const day = (d: string) => toDate(d).getTime() / 86_400_000;
  const share = (day(today) - day(`${year}-01-01`) + 1) / (day(`${year + 1}-01-01`) - day(`${year}-01-01`));
  const ahead = done - Math.floor(goal * share);
  return `${left}. ${ahead > 0 ? `You're ${plural(ahead)} ahead.` : ahead < 0 ? `${plural(-ahead)} behind pace.` : "Right on pace."}`;
}

/** A picture from the board's own server, or the title's first letter on a plain cover. */
function Cover({ src, title }: { src: string | null; title: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return src && broken !== src
    ? <img className="cover" src={src} alt="" loading="lazy" onError={() => setBroken(src)} />
    : <span className="cover blank" aria-hidden>{title.trim().charAt(0).toUpperCase()}</span>;
}
const savedCover = (b: Book) => (b.has_cover ? `/api/books/${b.id}/cover?v=${b.cover_id}` : null);

const Stars = ({ rating }: { rating: number }) => (
  <span className="stars" role="img" aria-label={`Rated ${rating} out of 5`}>
    {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={17} className={n <= rating ? "on" : ""} aria-hidden />)}
  </span>
);

export function BooksPage({ today }: { today: string }) {
  const { data, error } = useBooks();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [open, setOpen] = useState<Book | "new" | null>(null);
  const [setting, setSetting] = useState(false);
  const books = data?.books ?? [];
  const done = finishedIn(books, year);
  const goal = data?.goals[year];
  const celebration = useCelebration(String(year), Math.min(done.length, goal ?? 0), goal ?? 0);
  const reading = books.filter((b) => b.status === "reading");
  const want = books.filter((b) => b.status === "want");
  return (
    <>
      <header className="page-head">
        <h1>Books</h1>
        <button className="button primary push" onClick={() => setOpen("new")}><Plus size={18} /> Book</button>
      </header>
      <ErrorText error={error} />
      {data?.lookup.problem && (
        <p className="waiting" role="status">
          <WifiOff size={18} aria-hidden /> {data.lookup.problem === "offline" ? "No internet right now." : "Open Library isn't answering right now."} Details
          and covers for {plural(data.lookup.waiting)} will be looked up once it's back.
        </p>
      )}
      {data && (
        <>
          <section className="card">
            <Stepper unit="year" lastReached={year > thisYear} onStep={(by) => setYear(year + by)}><h2>{year}</h2></Stepper>
            <div className="book-goal">
              {goal ? (
                <Ring big share={done.length / goal} text={`${done.length}/${goal}`} label={`${done.length} of ${plural(goal)}`} />
              ) : <BookOpenText className="goal-icon" size={52} strokeWidth={1.5} aria-hidden />}
              <p>
                <strong>{goal ? `${done.length} of ${plural(goal)} read` : `${plural(done.length)} read`}</strong>
                <span className="muted">{goal ? pace(done.length, goal, year, today) : "How many would you like to read this year?"}</span>
              </p>
              <button className="button small" onClick={() => setSetting(true)}>{goal ? "Change goal" : "Set a goal"}</button>
            </div>
            {(done.length > 0 || custom.buddy || custom.centerpiece) && <div className="shelf" role="group" aria-label={`Finished in ${year}`}>
              {[...done].reverse().map((b) => (
                <button key={b.id} className={`spine tone-${(b.id % 5) + 1}`} title={b.title} onClick={() => setOpen(b)}
                  style={{ height: 118 + ((b.id * 37) % 5) * 9 }}><span>{b.title}</span></button>
              ))}
              <Buddy outfit="glasses" /><Centerpiece />
            </div>}
          </section>
          <div className="home-grid">
            <div className="stack">
              <section className="card">
                <h2>Reading now</h2>
                {!reading.length && <p className="muted">Nothing at the moment.</p>}
                <ul className="list">{reading.map((b) => <BookRow key={b.id} book={b} onOpen={setOpen} />)}</ul>
              </section>
              <section className="card">
                <h2>Finished in {year}</h2>
                {!done.length && <p className="muted">None yet.</p>}
                <ul className="list">{done.map((b) => <BookRow key={b.id} book={b} onOpen={setOpen} />)}</ul>
              </section>
            </div>
            <section className="card">
              <h2>Want to read</h2>
              {!want.length && <p className="muted">Keep a list here of books to read someday.</p>}
              <ul className="list">{want.map((b) => <BookRow key={b.id} book={b} onOpen={setOpen} />)}</ul>
            </section>
          </div>
        </>
      )}
      {data?.lookup.enabled && <small>Book details and covers from <a href="https://openlibrary.org/" target="_blank" rel="noreferrer">Open Library</a>.</small>}
      {celebration}
      {open && <BookForm book={open === "new" ? undefined : open} today={today} onClose={() => setOpen(null)} />}
      {setting && <GoalForm year={year} goal={goal} onClose={() => setSetting(false)} />}
    </>
  );
}

const fields = ({ title, author, status, finished_on, rating, notes }: Book) => ({ title, author, status, finished_on, rating, notes });

function BookRow({ book, onOpen }: { book: Book; onOpen: (book: Book) => void }) {
  const save = useSave();
  return (
    <li className="book">
      <button className="item" onClick={() => onOpen(book)} aria-label={`Open ${book.title}`}>
        <Cover src={savedCover(book)} title={book.title} />
        <span>
          <strong>{book.title}</strong>
          <small>{[book.author, book.finished_on && format(book.finished_on, { month: "short", day: "numeric" })].filter(Boolean).join(" · ")}</small>
          {book.rating && <Stars rating={book.rating} />}
          {book.notes && <small className="excerpt">{book.notes}</small>}
        </span>
      </button>
      {book.status === "want" && (
        <button className="button small" disabled={save.isPending} aria-label={`Start ${book.title}`}
          onClick={() => save.mutate({ method: "PUT", path: `/books/${book.id}`, body: { ...fields(book), status: "reading" } })}>Start</button>
      )}
      {book.status === "reading" && (
        // Opens the form, since finishing a book is when she'll want to rate it.
        <button className="button small" aria-label={`Finish ${book.title}`} onClick={() => onOpen({ ...book, status: "finished" })}>Finished</button>
      )}
      {book.status === "finished" && (
        <button className="icon-button" aria-label={`Change ${book.title}`} onClick={() => onOpen(book)}><Pencil size={15} /></button>
      )}
      <ErrorText error={save.error} />
    </li>
  );
}

/** Matches to choose from. Without internet it says so, and tries again by itself until it works. */
function Matches({ title, author, onPick }: { title: string; author: string; onPick: (found: FoundBook) => void }) {
  const found = useGet<FoundBook[]>(`/books/lookup?${new URLSearchParams({ title, author })}`, {
    refetchInterval: (query) => (query.state.status === "error" ? 10_000 : false), staleTime: Infinity,
  });
  if (found.error && !found.data)
    return (
      <p className="waiting" role="status">
        <WifiOff size={18} aria-hidden /> {found.error.message} This keeps trying by itself. You can also type the book in and
        save it, and it will be looked up later.
      </p>
    );
  if (!found.data) return <p className="muted" role="status">Looking…</p>;
  if (!found.data.length) return <p className="muted" role="status">Nothing found. Check the spelling, or just type it in.</p>;
  return (
    <ul className="results matches" aria-label="Matches">
      {found.data.map((b) => (
        <li key={b.work_key}>
          <button type="button" onClick={() => onPick(b)}>
            <Cover src={b.cover_id ? `/api/books/covers/${b.cover_id}` : null} title={b.title} />
            <span><b>{b.title}</b><small>{[b.author, b.year].filter(Boolean).join(" · ")}</small></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function BookForm({ book, today, onClose, onSaved }: { book?: Book; today: string; onClose: () => void; onSaved?: () => void }) {
  const [form, setForm] = useState({
    title: book?.title ?? "", author: book?.author ?? "", status: book?.status ?? ("reading" as BookStatus),
    finished_on: book?.finished_on ?? today, rating: book?.rating ?? null, notes: book?.notes ?? "",
  });
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const { data } = useBooks();
  const enabled = data?.lookup.enabled;
  const [asked, setAsked] = useState<{ title: string; author: string } | null>(null);
  // null: she took the cover off. undefined: untouched, so the board keeps what it has.
  const [picked, setPicked] = useState<Pick<FoundBook, "work_key" | "cover_id"> | null | undefined>();
  const lookUp = () => form.title.trim() && setAsked({ title: form.title.trim(), author: form.author.trim() });
  const cover = picked ? picked.cover_id && `/api/books/covers/${picked.cover_id}` : picked === null || !book ? null : savedCover(book);
  const save = useSave(() => { onSaved?.(); onClose(); });
  const path = book ? `/books/${book.id}` : "/books";
  const finished = form.status === "finished";
  return (
    <Dialog title={book ? book.title : "Add a book"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => {
          save.mutate({ method: book ? "PUT" : "POST", path, body: { ...form, finished_on: finished ? form.finished_on : null, ...(picked !== undefined && { work_key: picked?.work_key ?? null, cover_id: picked?.cover_id ?? null }) } });
        }}
        extra={book && <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />}
      >
        <div className="book-top">
          {cover && <Cover src={cover} title={form.title} />}
          <div className="pair">
          <Field label="Title"><input required autoFocus={!book} maxLength={200} autoComplete="off" value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Author (optional)"><input maxLength={200} autoComplete="off" value={form.author} onChange={(e) => set({ author: e.target.value })} /></Field>
          </div>
        </div>
        {enabled && (
          <div className="row wrap">
            <button type="button" className="button small" disabled={!form.title.trim()} onClick={lookUp}><Search size={16} /> {cover ? "Find a different one" : "Look it up"}</button>
            {cover && <button type="button" className="button small" onClick={() => setPicked(null)}>Remove cover</button>}
            {!asked && !cover && <small>Finds the author and cover</small>}
          </div>
        )}
        {asked && (
          <Matches {...asked} onPick={(b) => {
            set({ title: b.title, author: b.author });
            setPicked({ work_key: b.work_key, cover_id: b.cover_id });
            setAsked(null);
          }} />
        )}
        <Choice<BookStatus>
          legend="Where are you with it?" value={form.status} onChange={(status) => set({ status })}
          options={[{ value: "want", label: "Want to read" }, { value: "reading", label: "Reading now" }, { value: "finished", label: "Finished" }]}
        />
        {finished && (
          <Field label="Finished on" hint="Counts toward that year's goal">
            <input type="date" required max={today} value={form.finished_on} onChange={(e) => set({ finished_on: e.target.value })} />
          </Field>
        )}
        {form.status !== "want" && (
          <div className="field">
            <span>Your rating</span>
            <div className="rate" role="group" aria-label="Your rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-label={`${n} out of 5`} aria-pressed={form.rating === n} className={n <= (form.rating ?? 0) ? "on" : ""}
                  onClick={() => set({ rating: form.rating === n ? null : n })}><Star size={30} aria-hidden /></button>
              ))}
              <span className="muted">{form.rating ? `${form.rating} out of 5` : "Not rated"}</span>
            </div>
          </div>
        )}
        <Field label="Notes"><textarea rows={5} maxLength={20000} placeholder="Favorite lines, thoughts, who to lend it to" value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

function GoalForm({ year, goal, onClose }: { year: number; goal?: number; onClose: () => void }) {
  const [books, setBooks] = useState(goal ?? 12);
  const save = useSave(onClose);
  const send = (value: number | null) => save.mutate({ method: "PUT", path: `/books/goals/${year}`, body: { books: value } });
  return (
    <Dialog title={`Goal for ${year}`} onClose={onClose}>
      <Form submit="Save" busy={save.isPending} error={save.error} onSubmit={() => send(books)}
        extra={goal && <DeleteButton label="Remove goal" busy={save.isPending} onDelete={() => send(null)} />}>
        <Field label="Books to read" hint={books > 0 ? `About ${books >= 12 ? `${+(books / 12).toFixed(1)} a month` : `one every ${+(12 / books).toFixed(1)} months`}` : undefined}>
          <input type="number" required autoFocus min={1} max={1000} value={books || ""} onChange={(e) => setBooks(Number(e.target.value))} />
        </Field>
      </Form>
    </Dialog>
  );
}

/** On Home, once there's a book in progress or a goal to follow. */
export function BooksCard({ today }: { today: string }) {
  const { data } = useBooks();
  const year = Number(today.slice(0, 4));
  const goal = data?.goals[year];
  const reading = data?.books.filter((b) => b.status === "reading") ?? [];
  if (!data || (!goal && !reading.length)) return null;
  const done = finishedIn(data.books, year).length;
  return (
    <section className="card">
      <header className="card-head"><h2>Books</h2><a href="#books">{goal ? `${done} of ${goal}` : "See all"}</a></header>
      <p className="reading-now">
        {reading.length ? <>{reading[0].title}{reading.length > 1 && <small> and {reading.length - 1} more</small>}</> : <span className="muted">Nothing started right now.</span>}
      </p>
    </section>
  );
}
