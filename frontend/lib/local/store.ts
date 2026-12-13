import type { Assessment, Closure, Extraction, Lang, Level, ModelVersion, Override, Repair, Role } from "../types";
import { device, team } from "../team";
import model1 from "./data/model_v1.mjs";
import { predictor, type Artefact, type Weights } from "./model";
import type { Chunk, Predict } from "./triage";

/** Everything the app remembers, kept in this device's own storage. Only a team code makes sync.ts share it. */
export interface SavedLine extends Chunk {
  source: string;
  flagged: boolean;
}
export interface Spot {
  lat: number;
  lng: number;
  accuracy_m: number;
}
export interface Call {
  id: string;
  created_by: Role;
  device: string;
  language: Lang;
  channel: string;
  status: "awaiting_consent" | "active" | "declined" | "ended";
  consent: boolean | null;
  consent_at: string | null;
  started_at: string;
  ended_at: string | null;
  incident_id: string | null;
  latch: Assessment | null;
  replay: { script: string; since: number; next: number } | null;
  spot: Spot | null; // where the caller's phone is, when they chose to share it
  lines: SavedLine[];
}
export interface Incident {
  id: string;
  number: number;
  call_id: string;
  level: Level | null;
  system_level: Level | null;
  status: string;
  assessment: Assessment | null;
  extraction: Extraction | null;
  repairs: Repair[];
  override: (Override & { rule_ids: string[] }) | null;
  closure: Closure | null;
  village: string | null;
  landmark: string | null;
  lat: number | null;
  lng: number | null;
  location_locked: boolean;
  exact: Spot | null;
  eta_at: string | null;
  asha_id: string | null;
  facility_id: string | null;
  ambulance_id: string | null;
  outcome: string | null;
  time_to_red_ms: number | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  timeline: { id: number; kind: string; detail: string; actor: string; ts: string }[];
  notes: { id: number; author: string; role: string; kind: string; text: string; ts: string }[];
}
export interface Feedback {
  id: number;
  incident_id: string;
  text: string;
  system_level: Level | null;
  corrected_level: Level;
  used_in: string | null;
  ts: string;
}
export interface Alert {
  id: number;
  incident_id: string;
  to_name: string;
  channel: string;
  status: string;
  message: string;
  ts: string;
  // Read by DutyService.java and lib/duty.ts, which ring the phones of this role.
  to_role: Role;
  level: Level | null;
  title: string;
  place: string;
  from: string;
}
export interface Entry {
  id: number;
  ts: string;
  actor: string;
  action: string;
  incident_id: string | null;
  detail: string | null;
}
export interface Data {
  calls: Record<string, Call>;
  incidents: Incident[];
  feedback: Feedback[];
  alerts: Alert[];
  audit: Entry[];
  models: ModelVersion[];
}

/**
 * Saved as a flat list of paths, such as incidents/JV-0001/level, each with its value as JSON text.
 * Two phones can then change different parts of one call without overwriting each other.
 */
export type Flat = Record<string, string>;
export type Edit = Record<string, string | null>; // null removes a path
interface Saved {
  tree: Flat; // what the team's server last said, or everything when there is no team
  pending: { id: number; set: Edit }[]; // changes made here that the server has not confirmed
}

const place = () => team() || "solo";
const KEY = () => `jv.db.${place()}`;
const MODEL = () => `jv.model.${place()}.`;
const CHANGED = "jv-changed";

const V1: ModelVersion = { id: "v1", number: 1, active: true, metrics: model1.metrics, training: model1.training, trained_by: "system", trained_at: "2026-12-12T06:00:00.000Z" };
const NO_CALL = { consent: null, consent_at: null, ended_at: null, incident_id: null, latch: null, replay: null, spot: null };
const NO_INCIDENT = {
  level: null, system_level: null, assessment: null, extraction: null, override: null, closure: null, village: null, landmark: null, lat: null, lng: null,
  asha_id: null, facility_id: null, ambulance_id: null, outcome: null, time_to_red_ms: null, closed_at: null, exact: null, eta_at: null,
};

let lastId = 0;
/** Grows with time and does not repeat between phones. */
export function uid(): number {
  lastId = Math.max(lastId + 1, Date.now() * 4096 + Math.floor(Math.random() * 4096));
  return lastId;
}

const byIndex = (_: unknown, n: number) => `n${String(n).padStart(4, "0")}`;
const byId = (row: { id: number }) => String(row.id);
// Lists that more than one phone adds to are saved row by row.
const LISTS: Record<string, (row: never, n: number) => string> = { lines: byIndex, repairs: byIndex, timeline: byId, notes: byId };

export function flatten(db: Data): Flat {
  const out: Flat = {};
  const put = (path: string, value: unknown) => {
    if (value !== null && value !== undefined) out[path] = JSON.stringify(value);
  };
  const fields = (path: string, row: object) => {
    for (const [field, value] of Object.entries(row)) {
      const key = LISTS[field];
      if (key) (value as never[]).forEach((item, n) => put(`${path}/${field}/${key(item, n)}`, item));
      else put(`${path}/${field}`, value);
    }
  };
  for (const call of Object.values(db.calls)) fields(`calls/${call.id}`, call);
  for (const inc of db.incidents) fields(`incidents/${inc.id}`, inc);
  for (const f of db.feedback) fields(`feedback/${f.id}`, f);
  for (const m of db.models) fields(`models/${m.id}`, m);
  for (const a of db.alerts) put(`alerts/${a.id}`, a);
  for (const e of db.audit) put(`audit/${e.id}`, e);
  return out;
}

export function build(flat: Flat): Data {
  type Row = Record<string, unknown>;
  const rows: Record<string, Record<string, Row>> = { calls: {}, incidents: {}, feedback: {}, models: {} };
  const whole: Record<string, unknown[]> = { alerts: [], audit: [] };
  for (const path of Object.keys(flat).sort()) {
    const [group, id, field, item] = path.split("/");
    if (whole[group]) whole[group].push(JSON.parse(flat[path]));
    else if (rows[group] && field) {
      const row = (rows[group][id] ||= {});
      if (item) ((row[field] ||= []) as unknown[]).push(JSON.parse(flat[path]));
      else row[field] = JSON.parse(flat[path]);
    }
  }
  // A row without its first field is a leftover of something that another phone deleted.
  const full = <T>(group: string, must: string, empty: object) =>
    Object.values(rows[group]).filter((r) => r[must] !== undefined).map((r) => ({ ...empty, ...r }) as T);
  const ids = (a: { id: number }, b: { id: number }) => a.id - b.id;
  const models = { ...rows.models, v1: { ...V1, ...rows.models.v1 } };
  return {
    calls: Object.fromEntries(full<Call>("calls", "created_by", NO_CALL).map((c) => [c.id, { ...c, lines: c.lines || [] }])),
    incidents: full<Incident>("incidents", "number", NO_INCIDENT)
      .map((i) => ({ ...i, repairs: i.repairs || [], timeline: (i.timeline || []).sort(ids), notes: (i.notes || []).sort(ids) }))
      .filter((i) => rows.calls[i.call_id]?.created_by)
      .sort((a, b) => a.number - b.number || a.id.localeCompare(b.id)),
    feedback: full<Feedback>("feedback", "text", { system_level: null, used_in: null }).sort(ids),
    alerts: (whole.alerts as Alert[]).sort(ids),
    audit: (whole.audit as Entry[]).sort(ids),
    models: (Object.values(models) as unknown as ModelVersion[]).filter((m) => m.metrics).sort((a, b) => a.number - b.number),
  };
}

export function apply(tree: Flat, set: Edit): void {
  for (const [path, value] of Object.entries(set)) {
    if (value === null) delete tree[path];
    else tree[path] = value;
  }
}

function read(): Saved {
  const saved = window.localStorage.getItem(KEY());
  return saved ? (JSON.parse(saved) as Saved) : { tree: team() ? {} : olderCalls(), pending: [] };
}
/** The first version of the app saved everything as one piece under another name. */
function olderCalls(): Flat {
  const old = window.localStorage.getItem("jv.data");
  if (!old) return {};
  const db = JSON.parse(old) as Data;
  for (const call of Object.values(db.calls)) call.device ||= device();
  for (const i of db.incidents) for (const row of [...i.timeline, ...i.notes]) row.id ||= uid();
  // Learned versions are trained again from the corrections, which stay.
  db.feedback.forEach((f) => (f.used_in = null));
  return flatten({ ...db, models: [] });
}
function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("The app's storage is full. Delete the saved calls in Profile.");
  }
}
const tell = () => window.dispatchEvent(new Event(CHANGED));

/** What this phone knows: the last confirmed state with its own waiting changes on top. */
function view(saved: Saved): Flat {
  const flat = { ...saved.tree };
  for (const p of saved.pending) apply(flat, p.set);
  return flat;
}
export const load = (): Data => build(view(read()));
export const waiting = () => read().pending;

/** Runs one change from start to end. If it throws, nothing is saved. Quiet changes do not refresh the screens. */
export function change<T>(work: (db: Data) => T, quiet = false): T {
  const saved = read();
  const db = build(view(saved));
  const before = flatten(db);
  const out = work(db);
  const after = flatten(db);
  const set: Edit = {};
  for (const path of Object.keys(before)) if (!(path in after)) set[path] = null;
  for (const path of Object.keys(after)) if (after[path] !== before[path]) set[path] = after[path];
  if (Object.keys(set).length) {
    if (team()) saved.pending.push({ id: uid(), set });
    else apply(saved.tree, set);
    write(KEY(), saved);
    if (!team()) window.localStorage.removeItem("jv.data"); // carried over by now
    if (team()) window.dispatchEvent(new Event("jv-send"));
  }
  if (!quiet) tell();
  return out;
}

/** For sync.ts: changes the confirmed state, or takes confirmed changes off the waiting list. */
export function confirm(edit: (tree: Flat) => void, done: number[] = []): void {
  const saved = read();
  edit(saved.tree);
  saved.pending = saved.pending.filter((p) => !done.includes(p.id));
  write(KEY(), saved);
  tell();
}

/** Calls back after a change here or in another tab of the same browser. */
export function onChange(call: () => void): () => void {
  const other = (e: StorageEvent) => e.key === KEY() && call();
  window.addEventListener(CHANGED, call);
  window.addEventListener("storage", other);
  return () => {
    window.removeEventListener(CHANGED, call);
    window.removeEventListener("storage", other);
  };
}

/** Removes the calls and learned versions of the team in use, or of the phone alone, from this phone only. */
export function wipe(): void {
  for (const key of Object.keys(window.localStorage)) if (key === KEY() || key.startsWith(MODEL())) window.localStorage.removeItem(key);
  if (!team()) window.localStorage.removeItem("jv.data");
  ready = null;
}

type Stored = Weights & { trained_at: string };
export function weightsText({ classes, vocabulary, idf, coef, intercept }: Artefact, trained_at: string): string {
  return JSON.stringify({ trained_at, classes, vocabulary, idf, coef, intercept } satisfies Stored);
}
export function saveWeights(version: string, text: string): void {
  try {
    window.localStorage.setItem(MODEL() + version, text);
  } catch {
    throw new Error("The app's storage is full. Delete the saved calls in Profile.");
  }
}
export const dropWeights = (version: string) => window.localStorage.removeItem(MODEL() + version);

function weights(row: ModelVersion): Weights | null {
  if (row.id === "v1") return model1;
  const saved = JSON.parse(window.localStorage.getItem(MODEL() + row.id) || "null") as Stored | null;
  return saved?.trained_at === row.trained_at ? saved : null;
}
/** The version in use, when its numbers have not reached this phone yet. */
export function missingWeights(): string | null {
  const row = load().models.find((m) => m.active);
  return row && ready?.stamp !== row.id + row.trained_at && !weights(row) ? row.id : null;
}

let ready: { id: string; stamp: string; predict: Predict } | null = null;
/** The version in use. The rules keep working without one. */
export function activeModel(db: Data): { id: string; predict: Predict } | null {
  const row = db.models.find((m) => m.active);
  if (!row) return null;
  const stamp = row.id + row.trained_at;
  if (ready?.stamp !== stamp) {
    const found = weights(row);
    if (!found) return null;
    ready = { id: row.id, stamp, predict: predictor(found) };
  }
  return ready;
}
