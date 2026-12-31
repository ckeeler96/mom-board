import { type ReactNode, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BuddyPeeking } from "./Buddy";
import { Branch, seasonOf } from "./Garden";
import { toDay } from "./dates";
import { cameBack, ReturnCode, signingInHere } from "./Google";

/* The iPad app: the same pages, with the board itself running next to them in ../../ipad/engine.js instead of on a Mac. */

type Answer = { status: number; headers: Record<string, string>; content: Uint8Array<ArrayBuffer> };

let engine: Worker | undefined;
let last = 0;
const waiting = new Map<number, { resolve: (answer: never) => void; reject: (error: Error) => void }>();

function ask<T>(what: "start" | "request" | "rescue" | "restore", details: object = {}): Promise<T> {
  engine ??= listen(new Worker(new URL("engine.js", document.baseURI), { type: "module" }));
  const id = ++last;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    engine!.postMessage({ id, ask: what, ...details });
  });
}

function listen(worker: Worker) {
  worker.onmessage = ({ data: { id, answer, problem } }) => {
    const { resolve, reject } = waiting.get(id)!;
    waiting.delete(id);
    if (problem) reject(new Error(problem));
    else resolve(answer as never);
  };
  worker.onerror = (e) => {
    waiting.forEach(({ reject }) => reject(new Error(e.message || "a file couldn't be loaded")));
    waiting.clear();
  };
  return worker;
}

const board = (method: string, path: string, body?: Uint8Array) => ask<Answer>("request", { method, path, body });

/** Everything the pages ask of /api goes to the engine. */
function connect() {
  const outside = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return outside(input, init);
    const body = typeof init?.body === "string" ? new TextEncoder().encode(init.body) : undefined;
    const { status, headers, content } = await board(init?.method ?? "GET", input, body);
    return new Response(status === 204 ? null : content, { status, headers });
  };
  // Pictures are asked for by the browser itself, so those come by way of the service worker.
  navigator.serviceWorker.addEventListener("message", ({ data, ports }) => {
    board("GET", data.path).then(
      (answer) => ports[0].postMessage(answer),
      () => ports[0].postMessage({ status: 503, headers: {}, content: null }),
    );
  });
  navigator.serviceWorker.startMessages();
}

/** Waits until every file is on the iPad, so nothing is downloaded twice and it opens without internet. */
async function ready() {
  const worker = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  const first = worker.installing;
  await new Promise<void>((resolve, reject) => {
    if (navigator.serviceWorker.controller) return resolve();
    navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
    first?.addEventListener("statechange", () => first.state === "redundant" && reject(new Error("the download didn't finish")));
    if (worker.active) location.reload(); // opened past the service worker, as a forced refresh does
  });
}

/** Only one window may have the board, or two would save over each other. Held for as long as this one is open. */
const alone = () => new Promise<boolean>((resolve) => {
  navigator.locks.request("board", { ifAvailable: true }, (lock) => {
    resolve(!!lock);
    return lock ? new Promise(() => {}) : undefined;
  });
});

const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

let started: Promise<void> | undefined; // once, however often React asks
async function start() {
  if (!(await alone())) throw new Error("busy");
  await ready();
  await ask("start");
  connect();
  navigator.storage.persist?.();
}

export function Start({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"install" | "starting" | "ready" | "busy" | "failed" | "code">(
    cameBack && !signingInHere ? "code" : installed || cameBack ? "starting" : "install");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (state !== "starting") return;
    started ??= start();
    started.then(() => setState("ready"), (e: Error) => {
      setProblem(e.message);
      setState(e.message !== "busy" ? "failed" : cameBack ? "code" : "busy");
    });
  }, [state]);
  if (state === "ready") return children;
  return (
    <main className="center welcome">
      <Branch season={seasonOf(toDay(new Date()))} />
      <section className="card" aria-label="My board">
        <BuddyPeeking />
        {state === "code" && <ReturnCode />}
        {state === "install" && (
          <>
            <h1>Put the board on your iPad</h1>
            <ol className="steps">
              <li>In Safari, tap the <strong>Share</strong> button, the square with an arrow pointing up.</li>
              <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
              <li>Open the board from its new bluebird icon.</li>
            </ol>
            <p className="muted">Everything you add is kept on this iPad. Only a town's rough position, for its weather, and book titles are looked up online, and Google Calendar if you connect it.</p>
            <button className="button" onClick={() => setState("starting")}>Just try it here</button>
            <p className="muted">What you add while trying it here won't move to the Home Screen app by itself.</p>
          </>
        )}
        {state === "starting" && (
          <div role="status">
            <h1>Opening your board…</h1>
            <p className="muted">The first time takes a minute and needs the internet.</p>
          </div>
        )}
        {state === "busy" && (
          <>
            <h1>The board is already open</h1>
            <p>It's open in another window. Close that one, then try again.</p>
            <button className="button primary" onClick={() => location.reload()}>Try again</button>
          </>
        )}
        {state === "failed" && (
          <>
            <h1>The board couldn't open</h1>
            <p>What you've saved is still on this iPad. If this was the first time, check the internet connection. Otherwise, make sure iPadOS is up to date.</p>
            <p className="muted">Details: {problem}</p>
            <button className="button primary" onClick={() => location.reload()}>Try again</button>
            <SaveCopy make={() => ask<Uint8Array<ArrayBuffer>>("rescue")} label="Save a copy of my data" />
          </>
        )}
      </section>
    </main>
  );
}

// ---------- Copies: the only other place the board's own data can be, since it is sent nowhere ----------

const COPIED = "last-copy";

async function backup() {
  const { status, content } = await board("GET", "/api/backup");
  if (status !== 200) throw new Error("The copy couldn't be made. Please try again.");
  return content;
}

/** Two taps: iPads only open the share sheet right after a tap, and making the copy can take a moment. */
function SaveCopy({ make, label, onSaved }: { make: () => Promise<Uint8Array<ArrayBuffer>>; label: string; onSaved?: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const prepare = () => {
    setBusy(true);
    setProblem("");
    make().then((data) => {
      if (!data.length) throw new Error("There's nothing saved here yet.");
      setFile(new File([data], `my-board-${toDay(new Date())}.db`, { type: "application/octet-stream" }));
    }).catch((e: Error) => setProblem(e.message)).finally(() => setBusy(false));
  };
  const save = async () => {
    try {
      if (navigator.canShare?.({ files: [file!] })) await navigator.share({ files: [file!] });
      else {
        const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file!), download: file!.name });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setProblem("The copy couldn't be saved. Please try again.");
      return; // she closed the sheet, so it isn't saved
    }
    localStorage.setItem(COPIED, toDay(new Date()));
    setFile(null);
    onSaved?.();
  };
  return (
    <>
      {file
        ? <button className="button primary" onClick={save}>It's ready. Choose where to save it</button>
        : <button className="button" disabled={busy} onClick={prepare}>{busy ? "Making the copy…" : label}</button>}
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}

export function Copies() {
  const client = useQueryClient();
  const [last, setLast] = useState(localStorage.getItem(COPIED));
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const bringBack = async (file?: File) => {
    if (!file || !confirm(`Replace everything on the board with "${file.name}"? What's on it now will be gone.`)) return;
    setBusy(true);
    setNote(null);
    try {
      const problem = await ask<string | null>("restore", { data: new Uint8Array(await file.arrayBuffer()) });
      setNote(problem ? { text: "Nothing was changed. That file isn't a copy of the board.", bad: true } : { text: "Done. The board is as it was in that copy." });
      await client.invalidateQueries();
    } catch {
      setNote({ text: "That didn't work. Close the board, open it again and check it before trying once more.", bad: true });
    }
    setBusy(false);
  };
  return (
    <section className="card">
      <h2>Copies</h2>
      <p>
        What you add to the board is kept on this iPad only. Removing the app from the Home Screen erases it, so save a copy now and then:
        choose <strong>Save to Files</strong>, then iCloud Drive.
      </p>
      <p className="muted">{last ? `Last copy: ${new Date(`${last}T12:00`).toLocaleDateString(undefined, { dateStyle: "long" })}` : "No copy saved yet."}</p>
      <div className="row wrap">
        <SaveCopy make={backup} label="Save a copy" onSaved={() => setLast(localStorage.getItem(COPIED))} />
        <label className="button file-button" aria-disabled={busy}>
          {busy ? "Bringing it back…" : "Bring back a copy"}
          <input type="file" disabled={busy} onChange={(e) => { bringBack(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      {note && <p className={note.bad ? "error" : undefined} role="status">{note.text}</p>}
    </section>
  );
}

const BEGAN = "first-day", LATER = "copy-later", DAY = 86_400_000;

/** On Home after a week without any copy, then once a month. */
export function CopyNudge({ today }: { today: string }) {
  const [gone, setGone] = useState(false);
  if (!localStorage.getItem(BEGAN)) localStorage.setItem(BEGAN, today);
  const copied = localStorage.getItem(COPIED);
  const days = (since: string) => (Date.parse(today) - Date.parse(since)) / DAY;
  const due = copied ? days(copied) >= 30 : days(localStorage.getItem(BEGAN)!) >= 7;
  if (gone || !due || days(localStorage.getItem(LATER) ?? "2000-01-01") < 7) return null;
  return (
    <section className="card copy-nudge" aria-label="Save a copy">
      <p className="grow">{copied ? "It's been a month since you saved a copy of the board." : "Your board is only on this iPad."} Save a copy to iCloud Drive, just in case.</p>
      <SaveCopy make={backup} label="Save a copy" onSaved={() => setGone(true)} />
      <button className="button" onClick={() => { localStorage.setItem(LATER, today); setGone(true); }}>Later</button>
    </section>
  );
}
