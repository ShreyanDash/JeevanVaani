import { PERMISSIONS, savedUser, titleOf } from "../accounts";
import { SAFETY, sentence } from "../format";
import { device, team } from "../team";
import type { CallState, Detail, Lang, Level, Line, Role, Summary, Text3, User } from "../types";
import demo from "./data/demo_scripts.json";
import scripts from "./data/first_aid_scripts.json";
import { LOW_CONFIDENCE, extract, repairs } from "./extract";
import { AMBULANCES, ASHAS, FACILITIES, busy, recommend, resources, villageAt } from "./help";
import { median, train } from "./model";
import { redact } from "./redact";
import { activeModel, change, dropWeights, load, saveWeights, uid, weightsText, type Call, type Data, type Incident, type Spot } from "./store";
import { removeWeights, sendWeights } from "./sync";
import { round, stamp, words } from "./text";
import { QUESTIONS, answerText, nextQuestion, spoken, type Answer, ORDER, RULE_LEVELS, evaluate, latch } from "./triage";

/**
 * The app's own engine. It answers the same paths as the FastAPI server in backend/, but runs on this device
 * and keeps everything in its storage, so the app needs no server. With a team code, sync.ts shares the changes.
 */
export class AppError extends Error {}

interface Body {
  text?: string;
  language?: Lang;
  channel?: string;
  agreed?: boolean;
  confidence?: number;
  start_ms?: number;
  end_ms?: number;
  source?: string;
  dtmf?: "1" | "2";
  question?: string;
  answer?: Answer;
  script_id?: string;
  flagged?: boolean;
  incident_id?: string;
  level?: Level;
  asha_id?: string | null;
  facility_id?: string | null;
  ambulance_id?: string | null;
  village?: string;
  landmark?: string;
  lat?: number;
  lng?: number;
  accuracy_m?: number;
  kind?: string;
  status?: string;
  outcome?: string;
}

const SCRIPTS = scripts.scripts as Record<string, { title: string } & Text3>;
const PROMPTS = scripts.prompts as Record<string, Text3>;
const LOG_LIMIT = 500;
const VERSIONS_KEPT = 5;
const now = () => new Date().toISOString();
const said = (v: string) => v.replace(/_/g, " ");

// ---- who is asking ----

function me(permission?: string): User {
  const user = savedUser();
  if (!user) throw new AppError("Enter your name first");
  if (permission && !PERMISSIONS[permission].includes(user.role)) throw new AppError(`This is not part of the ${titleOf(user.role)} role`);
  return user;
}
const signed = (u: User) => `${u.name} (${titleOf(u.role)})`;
const can = (u: User, permission: string) => u.permissions.includes(permission);

function log(db: Data, user: User, action: string, incident: string | null = null, detail: string | null = null): void {
  db.audit.push({ id: uid(), ts: now(), actor: signed(user), action, incident_id: incident, detail });
  if (db.audit.length > LOG_LIMIT) db.audit.splice(0, db.audit.length - LOG_LIMIT);
}

function callOf(db: Data, id: string, user: User): Call {
  const call = db.calls[id];
  if (!call || !(can(user, "call.any") || (call.created_by === user.role && call.device === device()))) throw new AppError("Call not found");
  return call;
}
function incidentOf(db: Data, id: string | undefined, user: User, mustBeOpen = false): Incident {
  const inc = db.incidents.find((i) => i.id === id);
  if (!inc || !can(user, "incident.list") || (user.role === "asha" && !inc.asha_id)) throw new AppError("Call not found");
  if (mustBeOpen && inc.status === "closed") throw new AppError("This call is closed");
  return inc;
}
const event = (inc: Incident, kind: string, detail: string, actor: string) => {
  inc.timeline.push({ id: uid(), kind, detail, actor, ts: now() });
  inc.updated_at = now();
};

/** Tells a role about a call. Phones that are on duty ring. The exact place stays out, because a locked phone can show it. */
function alert(db: Data, inc: Incident, to_role: Role, to_name: string, title: string): void {
  const message = redact(`JeevanVaani ${inc.level || "NEW"} ${inc.id}: ${title}. ${inc.village || "location not known"}.`);
  db.alerts.push({
    id: uid(), incident_id: inc.id, to_name, channel: "in_app", status: "shown_in_app", message, ts: now(),
    to_role, level: inc.level, title: sentence(title), place: inc.village || "", from: device(),
  });
}

// ---- the path every spoken line takes: redact, save, rules, fields ----

function apply(db: Data, call: Call, inc: Incident, final: boolean): void {
  const model = activeModel(db);
  const previous = call.latch || inc.assessment;
  const a = latch(previous, evaluate(call.lines, model?.predict || null, model?.id || null, final));
  call.latch = a;
  const before = inc.level;
  inc.system_level = a.level;
  inc.assessment = a;
  inc.extraction = extract(spoken(call.lines), a);
  const override = inc.override;
  if (override && !override.superseded) {
    // The dispatcher's level stands unless a more serious rule fires that they had not seen.
    const unseen = a.rule_ids.filter((r) => !override.rule_ids.includes(r) && ORDER(RULE_LEVELS[r]) > ORDER(override.level));
    if (unseen.length) {
      inc.level = a.level;
      inc.override = { ...override, superseded: true };
      event(inc, "risk", `New evidence after the override. Raised to ${a.level} by ${unseen.join(", ")}.`, "system");
    } else inc.level = override.level;
  } else {
    inc.level = a.level;
    if (ORDER(a.level) > ORDER(before) || (previous && previous.primary_rule !== a.primary_rule)) event(inc, "risk", a.explanation, "system");
  }
  if (a.level === "RED" && inc.time_to_red_ms === null && call.lines.length) inc.time_to_red_ms = call.lines[call.lines.length - 1].end_ms;

  if (!inc.location_locked) {
    const heard = inc.extraction.location_text;
    if (heard && heard !== inc.village) {
      inc.village = heard;
      const spot = villageAt(heard);
      if (!inc.exact) [inc.lat, inc.lng] = spot ? [spot.lat, spot.lng] : [null, null];
      event(inc, "location", `Location heard: ${heard}`, "system");
    }
    inc.landmark = inc.extraction.landmark || inc.landmark;
  }
  if (inc.level && inc.level !== "GREEN" && ORDER(inc.level) > ORDER(before)) alert(db, inc, "dispatcher", "Dispatchers", a.label);
  if (!final) inc.repairs.push(...repairs(spoken(call.lines), a, inc.extraction, new Set(inc.repairs.map((r) => r.key)), call.language));
  inc.updated_at = now();
}

function pin(inc: Incident, spot: Spot): void {
  inc.exact = spot;
  [inc.lat, inc.lng] = [spot.lat, spot.lng];
  event(inc, "location", `The caller shared their exact place, within ${spot.accuracy_m} metres`, "system");
}

function ingest(db: Data, call: Call, b: { text: string; confidence: number; start_ms?: number; end_ms?: number; source: string }): void {
  const text = redact(b.text.trim().slice(0, 1000));
  const last = call.lines[call.lines.length - 1]?.end_ms || 0;
  let { start_ms, end_ms } = b;
  if (start_ms === undefined) {
    end_ms = Math.max(last, Date.now() - Date.parse(call.consent_at || now()));
    start_ms = Math.max(last, end_ms - Math.trunc((words(text).length / 2.5) * 1000));
  }
  start_ms = Math.max(0, Math.round(start_ms));
  end_ms = Math.max(start_ms, Math.round(end_ms ?? start_ms));
  call.lines.push({ text, confidence: b.confidence, start_ms, end_ms, source: b.source, flagged: false });

  let inc = db.incidents.find((i) => i.id === call.incident_id);
  if (!inc) {
    const number = Math.max(0, ...db.incidents.map((i) => i.number)) + 1;
    inc = {
      // Two phones can open a call at the same moment, so in a team the number also names the phone.
      id: `JV-${String(number).padStart(4, "0")}${team() ? `-${device().slice(0, 3)}` : ""}`, number, call_id: call.id, level: null, system_level: null, status: "open", assessment: null,
      extraction: null, repairs: [], override: null, closure: null, village: null, landmark: null, lat: null, lng: null, location_locked: false,
      asha_id: null, facility_id: null, ambulance_id: null, outcome: null, time_to_red_ms: null, created_at: now(), updated_at: now(),
      closed_at: null, exact: null, eta_at: null, timeline: [], notes: [],
    };
    db.incidents.push(inc);
    if (call.spot) pin(inc, call.spot);
    call.incident_id = inc.id;
    event(inc, "call", "Ticket opened. Caller agreed to transcription.", "system");
  }
  apply(db, call, inc, false);
}

function finish(db: Data, call: Call): void {
  if (call.status !== "active") return;
  call.status = "ended";
  call.ended_at = now();
  call.replay = null;
  const inc = db.incidents.find((i) => i.id === call.incident_id);
  if (inc) {
    apply(db, call, inc, true);
    event(inc, "call", "Call ended.", "system");
  }
  call.latch = null;
}

/** Plays sample calls by the clock, so they carry on after a page change or a restart. */
function playSamples(): void {
  const due = (c: Call) => {
    if (c.device !== device()) return null; // the phone that started it plays it
    const chunks = demo.scripts.find((s) => s.id === c.replay?.script)?.chunks || [];
    const chunk = c.replay && chunks[c.replay.next];
    return !!c.replay && (!chunk || Date.now() - c.replay.since >= chunk.end_ms) ? { chunk } : null;
  };
  const waiting = () => Object.values(load().calls).some((c) => c.replay && due(c));
  while (waiting())
    change((db) => {
      const call = Object.values(db.calls).find((c) => c.replay && due(c))!;
      const chunk = due(call)?.chunk;
      if (!chunk) return finish(db, call);
      ingest(db, call, { ...chunk, source: "scripted" });
      call.replay!.next++;
    });
}
if (typeof window !== "undefined") setInterval(playSamples, 500);

// ---- what each role sees ----

function mask(text: string, inc: Incident, user: User): string {
  if (can(user, "location.exact")) return text;
  // Landmarks are said out loud, so they must also leave the conversation for roles without the exact place.
  for (const place of [inc.landmark, inc.extraction?.landmark]) if (place) text = text.split(place).join("[LANDMARK]");
  return text;
}

function summary(inc: Incident, user: User): Summary {
  const show = can(user, "location.exact");
  return {
    id: inc.id, call_id: inc.call_id, level: inc.level, system_level: inc.system_level, status: inc.status,
    label: inc.assessment?.label ?? null, primary_rule: inc.assessment?.primary_rule ?? null,
    emergency_type: inc.extraction?.emergency_type ?? null, human_review_required: !!inc.assessment?.human_review_required,
    model_score: inc.assessment?.model_score ?? null, village: inc.village, landmark: show ? inc.landmark : null, lat: show ? inc.lat : null,
    lng: show ? inc.lng : null, location_masked: !show, exact_m: show ? (inc.exact?.accuracy_m ?? null) : null, asha_id: inc.asha_id, facility_id: inc.facility_id, ambulance_id: inc.ambulance_id,
    overridden: !!inc.override && !inc.override.superseded, outcome: inc.outcome, time_to_red_ms: inc.time_to_red_ms,
    created_at: inc.created_at, updated_at: inc.updated_at, closed_at: inc.closed_at,
  };
}

const transcript = (call: Call, inc: Incident | null, user: User): Line[] =>
  call.lines.map((l, seq) => ({
    seq, text: inc ? mask(l.text, inc, user) : l.text, confidence: l.confidence, start_ms: l.start_ms, stamp: stamp(l.start_ms),
    low_confidence: l.confidence < LOW_CONFIDENCE, flagged: l.flagged, source: l.source,
  }));

function callState(db: Data, call: Call, user: User): CallState {
  const inc = db.incidents.find((i) => i.id === call.incident_id);
  const a = inc?.assessment || null;
  const ask = call.status === "active" && !call.replay ? nextQuestion(a, call.lines.map((l) => l.source)) : null;
  return {
    call: { id: call.id, status: call.status, language: call.language, consent: call.consent, replaying: !!call.replay },
    incident: inc ? summary(inc, user) : null,
    assessment: a,
    extraction: inc?.extraction || null,
    repairs: inc?.repairs || [],
    transcript: transcript(call, null, user),
    script: a ? SCRIPTS[a.script_id] : null, // from the first words, even before a level is set
    question: ask && { id: ask.id, text: ask.text },
    script_status: scripts.approval.status,
    help: {
      status: inc?.status || "open",
      names: [AMBULANCES.find((x) => x.id === inc?.ambulance_id)?.name, ASHAS.find((x) => x.id === inc?.asha_id)?.name].filter((n) => n !== undefined),
      eta_at: inc?.eta_at || null,
      sent_at: inc?.timeline.filter((e) => e.kind === "assign").at(-1)?.ts || null,
      shared_place: !!call.spot,
    },
  };
}

const CHANGED_ADVICE: Record<Level, string> = {
  RED: "Set to RED by a dispatcher. Confirm an ambulance and a facility now.",
  AMBER: "Set to AMBER by a dispatcher. Arrange a same-day check and keep watching for danger signs.",
  GREEN: "Set to GREEN by a dispatcher. Offer an ASHA follow-up.",
};

function detail(db: Data, inc: Incident, user: User): Detail {
  const call = db.calls[inc.call_id];
  const show = can(user, "location.exact");
  const a = inc.assessment;
  return {
    ...summary(inc, user),
    assessment: a,
    extraction: inc.extraction && { ...inc.extraction, landmark: show ? inc.extraction.landmark : null },
    repairs: inc.repairs,
    action: inc.level && a?.level && inc.level !== a.level ? CHANGED_ADVICE[inc.level] : (a?.suggested_action ?? null),
    override: inc.override,
    closure: inc.closure,
    call: { id: call.id, status: call.status, language: call.language, started_at: call.started_at, ended_at: call.ended_at, channel: call.channel },
    transcript: transcript(call, inc, user),
    timeline: inc.timeline.map((e) => ({ ...e, detail: mask(e.detail, inc, user) })),
    notes: inc.notes.map((n) => ({ ...n, text: mask(n.text, inc, user) })),
    assigned: show
      ? {
          asha: ASHAS.find((x) => x.id === inc.asha_id) || null,
          facility: FACILITIES.find((x) => x.id === inc.facility_id) || null,
          ambulance: AMBULANCES.find((x) => x.id === inc.ambulance_id) || null,
        }
      : null,
    safety_line: SAFETY,
  };
}

// ---- actions ----

function correct(db: Data, inc: Incident, level: Level): number {
  const text = spoken(db.calls[inc.call_id].lines).map((l) => l.text).join(", ");
  db.feedback.push({ id: uid(), incident_id: inc.id, text, system_level: inc.system_level, corrected_level: level, used_in: null, ts: now() });
  return db.feedback[db.feedback.length - 1].id;
}

function assign(db: Data, inc: Incident, b: Body, user: User): void {
  const ambulance = AMBULANCES.find((x) => x.id === b.ambulance_id);
  const asha = ASHAS.find((x) => x.id === b.asha_id);
  const facility = FACILITIES.find((x) => x.id === b.facility_id);
  if (!ambulance && !asha && !facility) throw new AppError("Choose at least one");
  if (ambulance && busy(db, inc.id).has(ambulance.id)) throw new AppError("That ambulance is on another call");
  inc.ambulance_id = ambulance?.id || inc.ambulance_id;
  inc.asha_id = asha?.id || inc.asha_id;
  inc.facility_id = facility?.id || inc.facility_id;
  if (inc.status === "open") inc.status = "assigned";
  const eta = ambulance && recommend(db, inc).ambulances.find((x) => x.id === ambulance.id)?.eta_min;
  if (eta) inc.eta_at = new Date(Date.now() + eta * 60_000).toISOString();
  const names = [ambulance, asha, facility].flatMap((x) => (x ? [x.name] : [])).join(", ");
  event(inc, "assign", `Dispatcher confirmed: ${names}`, signed(user));
  if (asha) {
    alert(db, inc, "asha", asha.name, inc.assessment?.label || "Patient needs a visit");
    event(inc, "alert", `Alert for ${asha.name}: shown in the app`, "system");
  }
  log(db, user, "assign", inc.id, names);
}

let training = false;
async function retrain(user: User): Promise<void> {
  if (training) throw new AppError("Training is already running");
  training = true;
  try {
    const before = load();
    const number = Math.max(...before.models.map((m) => m.number)) + 1;
    const rows = before.feedback.filter((f) => f.text.trim());
    const out = await train(`v${number}`, rows.map((f) => ({ text: f.text, label: f.corrected_level })));
    const trained_at = now();
    const text = weightsText(out, trained_at);
    await sendWeights(out.version, text); // the team's other phones need the numbers before they hear of the version
    saveWeights(out.version, text);
    change((db) => {
      db.models.forEach((m) => (m.active = false));
      db.models.push({ id: out.version, number, active: true, metrics: out.metrics, training: out.training, trained_by: signed(user), trained_at });
      for (const f of db.feedback) if (!f.used_in && rows.some((r) => r.id === f.id)) f.used_in = out.version;
      for (const old of db.models.filter((m) => m.number > 1).slice(0, -VERSIONS_KEPT)) {
        dropWeights(old.id);
        void removeWeights(old.id);
        db.models = db.models.filter((m) => m !== old);
      }
      log(db, user, "retrain", null, out.version);
    });
  } finally {
    training = false;
  }
}

// ---- paths ----

type Handler = (id: string, b: Body, rest: string) => unknown;
const GET: [pattern: RegExp, run: Handler][] = [
  [/^\/scripts$/, () => ({ version: scripts.version, approval: scripts.approval, scripts: SCRIPTS, prompts: PROMPTS })],
  [/^\/demo\/scripts$/, () => demo],
  [/^\/calls\/([^/]+)\/state$/, (id) => {
    const db = load();
    const user = me();
    return callState(db, callOf(db, id, user), user);
  }],
  // The caller's latest call, so they can come back to it after closing the app.
  [/^\/calls\/latest$/, () => {
    const user = me("call.start");
    const db = load();
    const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
    const open = (c: Call) => db.incidents.some((i) => i.id === c.incident_id && i.status !== "closed");
    const call = Object.values(db.calls)
      .filter((c) => c.device === device() && c.created_by === user.role && c.started_at > since && open(c))
      .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
    return call ? callState(db, call, user) : null;
  }],
  [/^\/incidents$/, () => {
    const user = me("incident.list");
    return load().incidents.filter((i) => user.role !== "asha" || i.asha_id).reverse().slice(0, 300).map((i) => summary(i, user));
  }],
  [/^\/incidents\/([^/]+)$/, (id) => {
    const user = me("incident.list");
    const db = load();
    const inc = incidentOf(db, id, user);
    // Screens reload often. One log entry per person per minute keeps the log readable.
    const since = new Date(Date.now() - 60_000).toISOString();
    if (!db.audit.some((e) => e.incident_id === id && e.actor === signed(user) && e.action === "view_incident" && e.ts > since))
      change((d) => log(d, user, "view_incident", id), true);
    return detail(db, inc, user);
  }],
  [/^\/incidents\/([^/]+)\/recommendation$/, (id) => {
    const db = load();
    return recommend(db, incidentOf(db, id, me("incident.assign")));
  }],
  [/^\/incidents\/([^/]+)\/report$/, (id) => {
    const user = me("incident.list");
    return change((db) => {
      const inc = incidentOf(db, id, user);
      log(db, user, "export_report", id);
      return { ...detail(db, inc, user), generated_at: now(), generated_by: signed(user) };
    }, true);
  }],
  [/^\/resources$/, () => {
    me("resources.view");
    return resources(load());
  }],
  [/^\/notifications$/, () => {
    me("alerts.view");
    return load().alerts.reverse().slice(0, 50);
  }],
  [/^\/feedback$/, () => {
    const user = me("feedback.view");
    const db = load();
    return db.feedback.reverse().map((f) => {
      const inc = db.incidents.find((i) => i.id === f.incident_id);
      return { ...f, text: inc ? mask(f.text, inc, user) : f.text };
    });
  }],
  [/^\/models$/, async () => {
    me("models.view");
    const { default: data } = await import("./data/dataset.mjs");
    return { versions: load().models, dataset: data.stats };
  }],
  [/^\/audit$/, () => {
    me("audit.view");
    return load().audit.reverse().slice(0, 200);
  }],
  [/^\/stats$/, () => {
    const db = load();
    const middle = median(db.incidents.flatMap((i) => (i.time_to_red_ms === null ? [] : [i.time_to_red_ms])));
    return {
      incidents: db.incidents.length,
      red: db.incidents.filter((i) => i.level === "RED").length,
      corrections: db.feedback.length,
      median_time_to_red_s: middle === null ? null : round(middle / 1000, 1),
      models: db.models.map((m) => ({ id: m.id, active: m.active, system: m.metrics.system })),
    };
  }],
];

const POST: [pattern: RegExp, run: Handler][] = [
  [/^\/calls\/start$/, (_, b) => {
    const user = me("call.start");
    return change((db) => {
      const id = crypto.randomUUID();
      db.calls[id] = {
        id, created_by: user.role, device: device(), language: b.language || "hi", channel: b.channel || "app", status: "awaiting_consent", consent: null, consent_at: null,
        started_at: now(), ended_at: null, incident_id: null, latch: null, replay: null, spot: null, lines: [],
      };
      log(db, user, "call_start");
      return { id };
    });
  }],
  [/^\/calls\/([^/]+)\/consent$/, (id, b) => {
    const user = me();
    return change((db) => {
      const call = callOf(db, id, user);
      if (call.status !== "awaiting_consent") throw new AppError("This was already answered");
      log(db, user, b.agreed ? "consent_yes" : "consent_no");
      if (!b.agreed) {
        delete db.calls[id]; // nothing about this call is kept
        return { notice: PROMPTS.no_consent };
      }
      Object.assign(call, { consent: true, consent_at: now(), status: "active" });
      return { notice: null };
    });
  }],
  [/^\/calls\/([^/]+)\/(utterance|replay)$/, (id, b, what) => {
    const user = me();
    return change((db) => {
      const call = callOf(db, id, user);
      if (!call.consent) throw new AppError("The caller has not agreed yet");
      if (call.status !== "active") throw new AppError("This call has ended");
      if (what === "replay") call.replay = { script: b.script_id || "", since: Date.now(), next: 0 };
      else if (b.dtmf)
        ingest(db, call, { text: b.dtmf === "1" ? "keypad 1: caller says the person is awake" : "keypad 2: unconscious", confidence: 1, source: "keypad" });
      else if (b.text?.trim())
        ingest(db, call, { text: b.text, confidence: b.confidence ?? 0.8, start_ms: b.start_ms, end_ms: b.end_ms, source: b.source || "speech" });
      else throw new AppError("Say or type something first");
      return callState(db, call, user);
    });
  }],
  [/^\/calls\/([^/]+)\/answer$/, (id, b) => {
    const user = me();
    return change((db) => {
      const call = callOf(db, id, user);
      if (!call.consent) throw new AppError("The caller has not agreed yet");
      if (call.status !== "active") throw new AppError("This call has ended");
      const q = QUESTIONS.find((x) => x.id === b.question);
      if (!q || !b.answer) throw new AppError("This question was not found");
      // A double press counts once.
      if (!call.lines.some((l) => l.source.startsWith(`q:${q.id}:`))) ingest(db, call, { text: answerText(q, b.answer), confidence: 1, source: `q:${q.id}:${b.answer}` });
      return callState(db, call, user);
    });
  }],
  [/^\/calls\/([^/]+)\/utterance\/(\d+)\/flag$/, (id, b, seq) => {
    const user = me("transcript.flag");
    return change((db) => {
      const call = callOf(db, id, user);
      call.lines[Number(seq)].flagged = !!b.flagged;
      log(db, user, "flag_line", call.incident_id, `line ${Number(seq) + 1}`);
    });
  }],
  [/^\/calls\/([^/]+)\/location$/, (id, b) => {
    const user = me();
    return change((db) => {
      const call = callOf(db, id, user);
      const { lat, lng } = b;
      if (!call.consent) throw new AppError("The caller has not agreed yet");
      if (lat === undefined || lng === undefined || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new AppError("That is not a place");
      const inc = db.incidents.find((i) => i.id === call.incident_id);
      if (inc?.status === "closed") throw new AppError("This call is closed");
      call.spot = { lat, lng, accuracy_m: Math.round(b.accuracy_m || 0) };
      if (inc) pin(inc, call.spot);
      log(db, user, "share_location", call.incident_id);
      return callState(db, call, user);
    });
  }],
  [/^\/calls\/([^/]+)\/end$/, (id) => {
    const user = me();
    return change((db) => finish(db, callOf(db, id, user)));
  }],
  [/^\/dispatcher\/override$/, (_, b) => {
    const user = me("triage.override");
    return change((db) => {
      const inc = incidentOf(db, b.incident_id, user, true);
      const level = b.level as Level;
      const before = inc.level;
      inc.override = { level, by: signed(user), at: now(), rule_ids: inc.assessment?.rule_ids || [] };
      inc.level = level;
      event(inc, "override", `Dispatcher set ${level} (system said ${inc.system_level || "nothing yet"}).`, signed(user));
      log(db, user, "override", inc.id, `${before} to ${level}`);
      return { feedback_id: level !== inc.system_level ? correct(db, inc, level) : null };
    });
  }],
  [/^\/incidents\/([^/]+)\/assign$/, (id, b) => {
    const user = me("incident.assign");
    return change((db) => assign(db, incidentOf(db, id, user, true), b, user));
  }],
  [/^\/incidents\/([^/]+)\/edit$/, (id, b) => {
    const user = me("incident.edit");
    return change((db) => {
      const inc = incidentOf(db, id, user, true);
      if (b.village !== undefined) {
        inc.village = redact(b.village.trim()) || null;
        const spot = villageAt(inc.village);
        if (!inc.exact) [inc.lat, inc.lng] = spot ? [spot.lat, spot.lng] : [null, null];
      }
      if (b.landmark !== undefined) inc.landmark = redact(b.landmark.trim()) || null;
      if (b.lat !== undefined && b.lng !== undefined) [inc.lat, inc.lng, inc.exact] = [b.lat, b.lng, null];
      inc.location_locked = true;
      event(inc, "location", `Location set by hand: ${inc.village || "map position"}`, signed(user));
      log(db, user, "edit_location", inc.id);
    });
  }],
  [/^\/incidents\/([^/]+)\/note$/, (id, b) => {
    const user = me("incident.note");
    return change((db) => {
      const inc = incidentOf(db, id, user);
      inc.notes.push({ id: uid(), author: signed(user), role: user.role, kind: b.kind || "note", text: redact((b.text || "").trim().slice(0, 2000)), ts: now() });
      event(inc, "note", b.kind === "voice" ? "Voice note added" : "Note added", signed(user));
      log(db, user, "note", inc.id);
    });
  }],
  [/^\/incidents\/([^/]+)\/field-update$/, (id, b) => {
    const user = me("field.update");
    return change((db) => {
      const inc = incidentOf(db, id, user, true);
      inc.status = b.status || inc.status;
      if (inc.status === "needs_help") alert(db, inc, "dispatcher", "Dispatchers", "The health worker needs help");
      event(inc, "field", `Field status: ${said(inc.status)}`, signed(user));
      log(db, user, "field_update", inc.id, inc.status);
    });
  }],
  [/^\/incidents\/([^/]+)\/close$/, (id, b) => {
    const user = me("incident.close");
    return change((db) => {
      const inc = incidentOf(db, id, user, true);
      finish(db, db.calls[inc.call_id]);
      const outcome = b.outcome || "handed_over";
      if (outcome === "false_positive" && inc.system_level !== "GREEN") correct(db, inc, "GREEN");
      Object.assign(inc, { status: "closed", outcome, closed_at: now(), closure: { outcome, by: signed(user), at: now() } });
      event(inc, "close", `Closed: ${said(outcome)}`, signed(user));
      log(db, user, "close", inc.id, outcome);
    });
  }],
  [/^\/models\/retrain$/, () => retrain(me("models.manage"))],
  [/^\/models\/([^/]+)\/activate$/, (id) => {
    const user = me("models.manage");
    return change((db) => {
      if (!db.models.some((m) => m.id === id)) throw new AppError("No such version");
      db.models.forEach((m) => (m.active = m.id === id));
      log(db, user, "activate_model", null, id);
    });
  }],
  [/^\/redact\/preview$/, (_, b) => ({ redacted: redact((b.text || "").slice(0, 2000)) })],
];

/** Answers one request. A request with a body changes something, one without only reads. */
export async function handle(path: string, body?: unknown): Promise<unknown> {
  playSamples();
  for (const [pattern, run] of body === undefined ? GET : POST) {
    const m = pattern.exec(path);
    if (m) return run(decodeURIComponent(m[1] || ""), (body || {}) as Body, m[2] || "");
  }
  throw new AppError(`Nothing answers ${path}`);
}
