// Writes out/sw.js, which keeps a copy of the website on the device so it opens without internet.
import { createHash } from "node:crypto";
import { cpSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const OUT = new URL("../out", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const files = function* (dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
};
const hash = createHash("sha256");
const urls = [];
for (const path of [...files(OUT)].sort()) {
  const url = "/" + relative(OUT, path).split(sep).join("/");
  if (/^\/(sw\.js|404)|\.txt$/.test(url)) continue;
  hash.update(url).update(readFileSync(path));
  urls.push(encodeURI(url.replace(/index\.html$/, "")));
}

writeFileSync(
  join(OUT, "sw.js"),
  `const CACHE = "jv-${hash.digest("hex").slice(0, 12)}";
const FILES = ${JSON.stringify(urls)};
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) =>
  e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith("jv-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())),
);
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  // Pages come from the internet when it answers quickly, so updates arrive. Everything else has its version in its name.
  if (e.request.mode === "navigate") e.respondWith(fetch(e.request, { signal: AbortSignal.timeout(4000) }).catch(async () => (await saved()) || (await caches.match("/")) || Response.error()));
  else e.respondWith(saved().then((hit) => hit || fetch(e.request)));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async (open) => {
      if (!open.length) return self.clients.openWindow(e.notification.data);
      await open[0].focus();
      return open[0].navigate(e.notification.data);
    }),
  );
});
`,
);
// Firebase only publishes files from inside its own folder.
const SITE = join(OUT, "../../firebase/site");
rmSync(SITE, { recursive: true, force: true });
cpSync(OUT, SITE, { recursive: true });
console.log(`Offline copy: ${urls.length} files`);
