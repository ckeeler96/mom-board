// Runs the board's server code and database on the iPad, away from the page so it never stutters.
// The database lives in memory, and every change is on the iPad's storage before the page hears that it was saved.
import { loadPyodide } from "./engine/pyodide.mjs";

const FILE = "/data/mom-board.db";
const PIECE = 65536;
let py, bridge, saved = new Uint8Array(0), work = 0, line = Promise.resolve(), lastSearch = 0;

/** One thing at a time, in order. */
const inTurn = (task) => {
  const done = line.then(task);
  line = done.catch(() => {});
  return done;
};

// ---------- Keeping the data ----------

const storage = new Promise((resolve, reject) => {
  const open = indexedDB.open("board", 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("pieces"); };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});

async function load() {
  const pieces = (await storage).transaction("pieces").objectStore("pieces");
  const ask = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const [size, keys, values] = await Promise.all([ask(pieces.get("size")), ask(pieces.getAllKeys()), ask(pieces.getAll())]);
  const data = new Uint8Array(size ?? 0);
  let found = 0;
  keys.forEach((key, i) => {
    if (typeof key !== "number") return;
    data.set(values[i], key * PIECE);
    found += values[i].length;
  });
  if (found !== data.length) throw new Error("part of the saved board is missing");
  return data;
}

const same = (a, b) => a.length === b.length && indexedDB.cmp(a, b) === 0;

/** Store the pieces that changed, all or nothing. */
async function keep(all = false) {
  const now = py.FS.readFile(FILE);
  // SQLite counts its changes in the file's first page.
  if (!all && now.length === saved.length && same(now.subarray(24, 28), saved.subarray(24, 28)) && same(now.subarray(92, 96), saved.subarray(92, 96))) return;
  const change = (await storage).transaction("pieces", "readwrite", { durability: "strict" });
  const done = new Promise((resolve, reject) => {
    change.oncomplete = resolve;
    change.onabort = change.onerror = () => reject(change.error ?? new Error("the iPad refused"));
  });
  const pieces = change.objectStore("pieces");
  const count = Math.ceil(now.length / PIECE);
  for (let i = 0; i < count; i++) {
    const piece = now.slice(i * PIECE, (i + 1) * PIECE);
    if (!same(piece, saved.subarray(i * PIECE, (i + 1) * PIECE))) pieces.put(piece, i);
  }
  pieces.delete(IDBKeyRange.bound(count, Infinity));
  pieces.put(now.length, "size");
  await done;
  saved = now;
}

// ---------- The internet: weather and books come in, only a rough position or a title goes out.
// Google is asked and told only what app/google.py says, once she has signed in ----------

async function lookUp(id, address) {
  if (address.startsWith("https://openlibrary.org/")) { // it asks for at most one search a second
    const wait = Math.max(0, lastSearch + 1000 - Date.now());
    lastSearch = Date.now() + wait;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  let status = 0, content = navigator.onLine ? "service" : "offline";
  try {
    const { url = address, ...how } = address.startsWith("{") ? JSON.parse(address) : {};
    if (url !== address) {
      if (!/^https:\/\/(oauth2|www)\.googleapis\.com\//.test(url)) throw new Error("not Google");
      if (!how.body) delete how.body;
    }
    const response = await fetch(url, { ...how, signal: AbortSignal.timeout(20_000), credentials: "omit", referrerPolicy: "no-referrer" });
    content = new Uint8Array(await response.arrayBuffer());
    status = response.status;
  } catch { /* told apart above */ }
  bridge.answer(id, address, status, content);
}

async function finish(id, attempt) {
  for (;;) {
    const result = await inTurn(async () => {
      const out = await attempt();
      if (typeof out !== "string") await keep();
      startJobs();
      return out;
    });
    if (typeof result !== "string") return result;
    await lookUp(id, result);
  }
}

function startJobs() {
  while (bridge.jobs.length) {
    const job = bridge.jobs.pop(0), id = ++work;
    finish(id, () => bridge.run(id, job)).catch(console.error).finally(() => job.destroy());
  }
}

// ---------- What the page can ask for ----------

const bytes = (proxy) => { const copy = proxy.toJs(); proxy.destroy?.(); return copy; };

const can = {
  async start() {
    const [engine, code, data] = await Promise.all([
      loadPyodide({ indexURL: new URL("./engine/", import.meta.url).href }),
      fetch(new URL("./engine/board.zip", import.meta.url)).then((r) => { if (!r.ok) throw new Error("a file is missing"); return r.arrayBuffer(); }),
      load(),
    ]);
    py = engine;
    py.unpackArchive(code, "zip", { extractDir: "/board" });
    py.FS.mkdirTree("/data");
    if (data.length) py.FS.writeFile(FILE, data);
    saved = data;
    py.runPython("import sys; sys.path.insert(0, '/board')");
    bridge = py.pyimport("bridge");
    py.runPython("import bridge; bridge.main.prepare()");
    await keep();
  },

  async request({ method, path, body }) {
    const id = ++work;
    try {
      const answer = await finish(id, async () => {
        const out = await bridge.handle(id, method, path, body);
        if (typeof out === "string") return out;
        const [status, headers, content] = out;
        out.destroy();
        return { status, headers: JSON.parse(headers), content: bytes(content) };
      });
      return answer;
    } catch (error) {
      console.error(error);
      return { status: 507, headers: { "content-type": "application/json" },
        content: new TextEncoder().encode(JSON.stringify({ detail: "The iPad couldn't save that. Check that it has free space, then try again." })) };
    }
  },

  /** The file as it was last stored, even when the board can't start. */
  rescue: () => load(),

  restore: ({ data }) => inTurn(async () => {
    const problem = bridge.restore(data);
    if (!problem) await keep(true);
    return problem ?? null;
  }),
};

onmessage = async ({ data: { id, ask, ...rest } }) => {
  try {
    postMessage({ id, answer: await can[ask](rest) });
  } catch (error) {
    console.error(error);
    postMessage({ id, problem: String(error?.message ?? error).trim().split("\n").at(-1) });
  }
};
