// Keeps the whole app on the iPad, so it opens without internet, and hands pictures from the board to the page.
// BUILD and FILES are filled in by build.mjs.
const BUILD = "__BUILD__";
const FILES = __FILES__;
const SAFE = "__SAFE__";
const HERE = new URL("./", self.location.href);

self.addEventListener("install", (event) => event.waitUntil((async () => {
  const cache = await caches.open(BUILD);
  await Promise.all(FILES.map(async ([file, mark]) => {
    const address = new URL(file, HERE).href, tagged = `${address}?${mark}`;
    const had = await caches.match(tagged); // unchanged since the last version
    const response = had ?? await fetch(tagged, { cache: "no-cache" });
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    const headers = new Headers(response.headers);
    // Browsers then refuse to load from, or send anything to, any address that isn't on this list.
    headers.set("Content-Security-Policy", SAFE);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.delete("Content-Encoding");
    headers.delete("Content-Length");
    await cache.put(tagged, new Response(await response.arrayBuffer(), { headers }));
  }));
})()));

// A new version waits until the board is closed, then takes over the next time it opens.
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== BUILD) await caches.delete(name);
  await self.clients.claim();
})()));

async function fromBoard(event, path) {
  const page = await self.clients.get(event.clientId);
  if (!page) return Response.error();
  const { status, headers, content } = await new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (message) => resolve(message.data);
    page.postMessage({ path }, [channel.port2]);
  });
  return new Response(content, { status, headers });
}

self.addEventListener("fetch", (event) => {
  const address = new URL(event.request.url);
  if (event.request.method !== "GET" || address.origin !== HERE.origin) return;
  if (address.pathname.startsWith("/api/")) return event.respondWith(fromBoard(event, address.pathname + address.search));
  if (!address.pathname.startsWith(HERE.pathname)) return;
  const file = address.pathname.slice(HERE.pathname.length) || "index.html";
  const known = FILES.find(([name]) => name === file);
  if (known) event.respondWith(caches.open(BUILD).then((c) => c.match(`${new URL(file, HERE).href}?${known[1]}`)).then((r) => r ?? fetch(event.request)));
});
