import { SERVER, setTeam, team } from "../team";
import { apply, confirm, load, missingWeights, onChange, saveWeights, waiting, wipe, type Edit, type Flat } from "./store";

/**
 * Shares a team's calls through a Firebase Realtime Database, using its plain web address.
 * Changes are saved on the phone first and sent when there is internet. The rules are in firebase/database.rules.json.
 */
const at = (...path: string[]) => `${SERVER}/${path.join("/")}.json`;
const OFFLINE = "This needs the internet. Check the connection and try again.";

async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new Error(OFFLINE);
  });
}

// ---- what the screens show ----

export interface SyncState {
  online: boolean;
  problem: string | null;
}
let state: SyncState = { online: true, problem: null };
const watchers = new Set<(s: SyncState) => void>();
function show(next: Partial<SyncState>): void {
  const merged = { ...state, ...next };
  if (merged.online === state.online && merged.problem === state.problem) return;
  state = merged;
  watchers.forEach((w) => w(state));
}
export function watch(call: (s: SyncState) => void): () => void {
  watchers.add(call);
  call(state);
  return () => void watchers.delete(call);
}

// ---- hearing from the server ----

function leaves(path: string, data: unknown, out: Flat): void {
  if (typeof data === "string") out[path] = data;
  else if (data && typeof data === "object") for (const [k, v] of Object.entries(data)) leaves(path ? `${path}/${k}` : k, v, out);
}

/** Replaces one branch of the confirmed state. */
export function replace(tree: Flat, path: string, data: unknown): void {
  const branch = path.split("/").filter(Boolean).join("/");
  for (const key of Object.keys(tree)) if (!branch || key === branch || key.startsWith(`${branch}/`)) delete tree[key];
  leaves(branch, data, tree);
}

let sending: Edit | null = null;
let echoed = new Set<string>();

function hear(kind: "put" | "patch", text: string): void {
  const { path, data } = JSON.parse(text) as { path: string; data: unknown };
  confirm((tree) => {
    if (kind === "put") replace(tree, path, data);
    else for (const [key, value] of Object.entries((data || {}) as object)) replace(tree, `${path}/${key}`, value);
    // Our own change came back, so anything that arrives after it is newer.
    for (const [key, value] of Object.entries(sending || {})) if ((tree[key] ?? null) === value) echoed.add(key);
  });
}

let stream: EventSource | null = null;
let heard = 0;
function listen(): void {
  const code = team();
  if (!code) return;
  stream?.close();
  const es = new EventSource(at("teams", code));
  stream = es;
  heard = Date.now();
  const alive = () => {
    heard = Date.now();
    show({ online: true });
  };
  for (const kind of ["put", "patch"] as const)
    es.addEventListener(kind, (e) => {
      alive();
      try {
        hear(kind, (e as MessageEvent<string>).data);
      } catch (x) {
        show({ problem: (x as Error).message });
      }
      void send();
    });
  es.addEventListener("keep-alive", alive);
  es.onerror = () => show({ online: false });
}

// ---- sending changes ----

async function send(): Promise<void> {
  const code = team();
  if (!code || sending) return;
  try {
    for (let batch = waiting(); batch.length; batch = waiting()) {
      sending = Object.assign({}, ...batch.map((p) => p.set)) as Edit;
      echoed = new Set();
      let res = await ask(at("teams", code), { method: "PATCH", body: JSON.stringify(sending) });
      if (!res.ok && res.status < 500 && res.status !== 429) {
        // One bad change must not hold back the others, so try only the oldest.
        batch = batch.slice(0, 1);
        sending = batch[0].set;
        echoed = new Set();
        res = await ask(at("teams", code), { method: "PATCH", body: JSON.stringify(sending) });
        if (!res.ok && res.status < 500 && res.status !== 429) {
          show({ problem: "One change could not be shared with the team." });
          sending = {};
        }
      }
      if (!res.ok && Object.keys(sending).length) throw new Error(OFFLINE);
      const rest = Object.fromEntries(Object.entries(sending).filter(([path]) => !echoed.has(path)));
      confirm((tree) => apply(tree, rest), batch.map((p) => p.id));
      show({ online: true });
    }
  } catch {
    show({ online: false }); // still on the waiting list; the timer tries again
  } finally {
    sending = null;
  }
}

// ---- learned versions: large, so they are fetched only when needed ----

export async function sendWeights(version: string, text: string): Promise<void> {
  const code = team();
  if (!code) return;
  const res = await ask(at("weights", code, version), { method: "PUT", body: JSON.stringify(text) });
  if (!res.ok) throw new Error("The new version could not be shared with the team");
}
export async function removeWeights(version: string): Promise<void> {
  const code = team();
  if (code) await ask(at("weights", code, version), { method: "DELETE" }).catch(() => undefined); // only costs space if it stays
}

let fetching = false;
async function fetchWeights(): Promise<void> {
  const code = team();
  const version = code && !fetching && missingWeights();
  if (!version) return;
  fetching = true;
  try {
    const text = (await (await ask(at("weights", code, version))).json()) as string | null;
    if (typeof text === "string") saveWeights(version, text);
  } catch {
    /* the rules work without it, and the timer tries again */
  } finally {
    fetching = false;
  }
}

let started = false;
/** Starts sharing when this phone has a team code. Safe to call from every page. */
export function start(): void {
  if (started || !team()) return;
  started = true;
  listen();
  void send();
  void fetchWeights();
  window.addEventListener("jv-send", () => void send());
  const again = () => {
    listen();
    void send();
  };
  window.addEventListener("online", again);
  window.addEventListener("offline", () => show({ online: false }));
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && Date.now() - heard > 40_000 && again());
  setInterval(() => {
    // The server says something every 30 seconds. Silence means the line is dead even if the phone has not noticed.
    if (Date.now() - heard > 75_000 || stream?.readyState === EventSource.CLOSED) listen();
    void send();
    void fetchWeights();
  }, 5000);
  onChange(() => void fetchWeights());
}

// ---- teams ----

export async function makeTeam(code: string): Promise<void> {
  const res = await ask(at("teams", code, "made"), { method: "PUT", body: JSON.stringify(new Date().toISOString()) });
  if (!res.ok) throw new Error("The team could not be made. Try again.");
  setTeam(code);
}

export async function joinTeam(code: string): Promise<void> {
  const res = await ask(at("teams", code, "made"));
  if (!res.ok) throw new Error("The team could not be reached. Try again.");
  if (!(await res.json())) throw new Error("No team has this code. Check the letters, or press New code.");
  setTeam(code);
}

/** Forgets the team on this phone. The others keep the calls. */
export function leaveTeam(): void {
  stream?.close();
  wipe();
  setTeam(null);
}

/** Deletes the team's calls for everyone. The code keeps working, with nothing in it. */
export async function emptyTeam(): Promise<void> {
  const code = team();
  if (!code) return;
  const versions = load().models.filter((m) => m.number > 1);
  const res = await ask(at("teams", code), { method: "PUT", body: JSON.stringify({ made: new Date().toISOString() }) });
  if (!res.ok) throw new Error("The team's calls could not be deleted. Try again.");
  await Promise.all(versions.map((m) => removeWeights(m.id)));
}

