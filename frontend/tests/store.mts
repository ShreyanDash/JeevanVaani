/** Checks that calls survive being saved as paths, and that two phones' changes combine. */
import { deepStrictEqual as same } from "node:assert";
const box = new Map<string, string>();
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {
    localStorage: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) },
  }),
  setInterval: () => 0,
});
const { handle } = await import("../lib/local/index");
const { build, flatten, load, waiting, confirm, apply } = await import("../lib/local/store");
const { replace } = await import("../lib/local/sync");
const as = (role: string) => box.set("jv.me", JSON.stringify({ name: "Test", role }));
type Any = any; // eslint-disable-line

box.set("jv.team", "TESTCASE");
box.set("jv.device", "AAAAAAAA");
as("caller");
const { id } = (await handle("/calls/start", { language: "hi" })) as Any;
await handle(`/calls/${id}/consent`, { agreed: true });
await handle(`/calls/${id}/utterance`, { text: "mo bhauja ra delivery hela, bahut bleeding hauchi" });
same(build(flatten(load())), load());
const inc = load().incidents[0];
same([inc.id, inc.level], ["JV-0001-AAA", "RED"]);

const rang = load().alerts.map((a) => [a.to_role, a.level, a.from]);
same(rang, [["dispatcher", "RED", "AAAAAAAA"]]);

// The server confirms everything, then each phone changes the call without seeing the other's change.
const all = Object.assign({}, ...waiting().map((p) => p.set));
confirm((tree) => apply(tree, all), waiting().map((p) => p.id));
const server = flatten(load());
const start = new Map(box);
await handle(`/calls/${id}/utterance`, { text: "Nuagaon gaon, Shiv mandir paakhare" });
const fromCaller = Object.assign({}, ...waiting().map((p) => p.set));
box.clear();
start.forEach((v, k) => box.set(k, v));
box.set("jv.device", "BBBBBBBB");
as("dispatcher");
await handle(`/incidents/${inc.id}/assign`, { ambulance_id: ((await handle("/resources")) as Any).ambulances[0].id, asha_id: ((await handle("/resources")) as Any).ashas[0].id });
const fromDispatcher = Object.assign({}, ...waiting().map((p) => p.set));
apply(server, fromCaller);
apply(server, fromDispatcher);
const both = build(server).incidents[0];
same([both.village, both.status, !!both.asha_id, build(server).calls[id].lines.length], ["Nuagaon", "assigned", true, 2]);
same(both.timeline.map((e) => e.kind).filter((k) => ["location", "assign"].includes(k)).sort(), ["assign", "location"]);

// A shared place survives a village heard later, and the caller sees the help that is coming.
box.set("jv.device", "AAAAAAAA");
as("caller");
await handle(`/calls/${id}/location`, { lat: 12.9, lng: 77.6, accuracy_m: 8 });
await handle(`/calls/${id}/utterance`, { text: "Nuagaon gaon" });
same([load().incidents[0].lat, load().incidents[0].village], [12.9, "Nuagaon"]);
as("dispatcher");
await handle(`/incidents/${inc.id}/assign`, { ambulance_id: ((await handle("/resources")) as Any).ambulances[0].id });
as("caller");
const { help } = (await handle("/calls/latest")) as Any;
same([help.status, help.shared_place, help.names.length > 0], ["assigned", true, true]);
const wait = (Date.parse(help.eta_at) - Date.now()) / 60_000;
same(wait > 0 && wait < 180, true);
box.set("jv.device", "BBBBBBBB");

// A pressed answer is shared like any other line, raises the level, and a double press counts once.
as("caller");
box.set("jv.device", "AAAAAAAA");
const asked = ((await handle("/calls/start", {})) as Any).id;
await handle(`/calls/${asked}/consent`, { agreed: true });
const first = (await handle(`/calls/${asked}/utterance`, { text: "mora sanga ra jhada hauchi" })) as Any;
same([first.incident.level, first.question.id], ["AMBER", "awake"]);
await handle(`/calls/${asked}/answer`, { question: "awake", answer: "no" });
const second = (await handle(`/calls/${asked}/answer`, { question: "awake", answer: "yes" })) as Any;
same([second.incident.level, second.question.id, second.transcript.length], ["RED", "breathing", 2]);
same(build(flatten(load())).calls[asked].lines[1].source, "q:awake:no");
await handle(`/calls/${asked}/end`, {});
same(((await handle(`/calls/${asked}/state`)) as Any).question, null);
box.set("jv.device", "BBBBBBBB");

// The family SMS says who, what and where, without numbers that were spoken. The contacts are never shared.
const { helpText, person, saveFamily } = await import("../lib/family");
const { steps } = await import("../lib/steps");
box.set("jv.device", "AAAAAAAA");
saveFamily([person("Maa", "98765 43210", [])]);
const sick = ((await handle("/calls/start", {})) as Any).id;
await handle(`/calls/${sick}/consent`, { agreed: true });
const ill = (await handle(`/calls/${sick}/utterance`, { text: "mora sanga ra jhada hauchi, phone 9123456789" })) as Any;
const sms = helpText(ill, "Test", "en", { lat: 20.123456, lng: 85.5 });
for (const part of ["Test asked for emergency help.", "Problem: loose motions or vomiting.", "https://maps.google.com/?q=20.12346,85.50000 ", "has not called 112"]) same([part, sms.includes(part)], [part, true]);
same([sms.includes("9123456789"), sms.includes("URGENT"), sms.length < 700], [false, false, true]);
const worse = (await handle(`/calls/${sick}/answer`, { question: "awake", answer: "no" })) as Any;
for (const lang of ["en", "hi", "or"] as const) same([helpText(worse, "Test", lang, null).includes("undefined"), helpText(worse, "Test", lang, null).includes("maps")], [false, false]);
same(helpText(worse, "Test", "en", null).includes("URGENT!"), true);
same(JSON.stringify(flatten(load())).includes("9876543210"), false);
for (const [n, p] of [["", "9876543210"], ["Maa", "12345"], ["Maa", "98765abcde"], ["Again", "+919876543210"]]) {
  let refused = false;
  try { person(n, p, n === "Again" ? [{ name: "Maa", phone: "9876543210" }] : []); } catch { refused = true; }
  same([n, p, refused], [n, p, true]);
}
await handle(`/calls/${sick}/end`, {});

// Every advice text splits into steps without losing a word.
const advice = ((await handle("/scripts")) as Any).scripts as Record<string, Any>;
for (const [key, s] of Object.entries(advice)) for (const lang of ["en", "hi", "or"]) {
  same([key, lang, steps(s[lang]).join(" ")], [key, lang, s[lang]]);
  same([key, lang, steps(s[lang]).length > 1], [key, lang, true]);
}
box.set("jv.device", "BBBBBBBB");

// A caller cannot open a call from another phone, and a refused call leaves nothing behind.
as("caller");
await handle(`/calls/${id}/state`).then(() => { throw Error("opened"); }, (e: Error) => same(e.message, "Call not found"));
const other = ((await handle("/calls/start", {})) as Any).id;
await handle(`/calls/${other}/consent`, { agreed: false });
same(Object.keys(load().calls).sort(), [id, asked, sick].sort());

// Server messages replace one branch only.
const tree = { "calls/x/a": "1", "calls/xy/a": "2", "audit/1": "3" } as Record<string, string>;
replace(tree, "/calls/x", { b: "4" });
replace(tree, "/audit/1", null);
same(tree, { "calls/xy/a": "2", "calls/x/b": "4" });
console.log("Saving and sharing: all checks passed.");
process.exit(0);
