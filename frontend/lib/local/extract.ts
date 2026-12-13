import type { Assessment, Extraction, Lang, Repair, Text3 } from "../types";
import scripts from "./data/first_aid_scripts.json";
import resources from "./data/resources.json";
import list from "./data/words.json";
import { B, round, words } from "./text";
import { RED_FLAGS, type Chunk } from "./triage";

/** Turns the (already redacted) words into fields. Same behaviour as backend/app/extraction.py. */
const VILLAGES = new Map(resources.villages.map((v) => [v.name.toLowerCase(), v.name]));
const NATIVE = list.native_villages as Record<string, string>;
const NOT_PLACE = new Set(list.not_place);
const LANDMARK_STOP = new Set(list.landmark_stop);
const WORD = "[^\\s,.!?।]";
const TOKENS = new RegExp(`${WORD}+`, "gu");
const PLACE = new RegExp(`(${WORD}+)\\s+(gaon|gaan|village|गांव|गाँव|गाव|ଗାଁ|ଗାଆଁ)(?!${WORD})`, "iu");
const PLACE_CAP = new RegExp(`${B}([A-Z][a-z]+)\\s+(?:sahi|pada)${B}`, "u");
const SUFFIX = new RegExp(`${B}([A-Z][a-z]+(?:pada|gaon|pur|sahi))${B}`, "u");
const SPOT =
  "(?:mandir|temple|masjid|mosque|church|school|bus stop|bus stand|hospital|bazaar|bazar|market|haat|pokhari|talab|pond|panchayat office|panchayat|station|bridge|pul|chowk|chhak|anganwadi|मंदिर|स्कूल|बस स्टॉप|बाजार|ମନ୍ଦିର|ସ୍କୁଲ|ବଜାର)";
const SIDE = "(?:ke paas|ke pass|ke samne|ke saamne|paakhare|pakhare|pakha re|para|ke nazdeek|के पास|के सामने|ପାଖରେ)";
const AFTER = new RegExp(`(?:(${WORD}+)\\s+)?(${SPOT})\\s+${SIDE}`, "iu");
const NEAR = new RegExp(`${B}(?:near|next to|beside|behind)\\s+(?:the\\s+|a\\s+)?((?:${WORD}+\\s+)?${SPOT})`, "iu");
const ONSET = new RegExp(
  `(since (?:this )?(?:morning|yesterday|last night|evening)|${B}(?:\\p{Nd}+|one|two|three|four|ek|do|teen|tin|char|dui|tini|aadha)\\s+` +
    "(?:minute|minutes|hour|hours|day|days|ghante|ghanta|din|dina)(?:\\s+(?:se|ago|pehle|pehele|hela))?|" +
    `subah se|sakalu|raat se|rati ru|shaam se|kal se|kali|yesterday|${B}kal${B}|aaj|aaji|this morning|abhi|ebe|just now|` +
    "सुबह से|कल से|रात से|अभी|କାଲି|ସକାଳୁ|ଆଜି|ଏବେ)",
  "iu",
);
const COUNT = new RegExp(
  `${B}(\\p{Nd}{1,2}|two|three|four|five|do|teen|tin|char|paanch|dui|tini)\\s+(?:people|persons|log|logon|jana|injured)${B}`,
  "iu",
);
const NUMBER: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, do: 2, teen: 3, tin: 3, char: 4, paanch: 5, dui: 2, tini: 3 };
const AGE = list.age.map(([group, ws]) => [group as string, new Set(ws as string[])] as const);
const MARKERS = Object.entries(list.markers).map(([lang, ws]) => [lang as Lang, new Set<string>(ws)] as const);
const NAMES: Record<Lang, string> = { or: "Odia", hi: "Hindi", en: "English" };
export const LOW_CONFIDENCE = 0.6;

function language(text: string): Extraction["language"] {
  const counts: Record<Lang, number> = { or: 0, hi: 0, en: 0 };
  for (const w of words(text)) {
    if (/[଀-୿]/.test(w)) counts.or++;
    else if (/[ऀ-ॿ]/.test(w)) counts.hi++;
    else for (const [lang, marks] of MARKERS) if (marks.has(w)) counts[lang]++;
  }
  const total = counts.or + counts.hi + counts.en;
  if (!total) return { primary: null, mix: [], code_mixed: false, confidence: 0 };
  const mix = (Object.entries(counts) as [Lang, number][])
    .filter(([, n]) => n)
    .sort((a, b) => b[1] - a[1])
    .map(([lang, n]) => ({ lang, name: NAMES[lang], share: round(n / total, 2) }));
  return {
    primary: mix[0].lang,
    mix,
    code_mixed: mix.filter((m) => m.share >= 0.15).length > 1,
    confidence: round(Math.min(0.95, 0.4 + 0.05 * total), 2),
  };
}

function village(text: string): [string | null, number] {
  for (const token of text.match(TOKENS) || []) {
    const known = VILLAGES.get(token.toLowerCase());
    if (known) return [known, 0.95];
    if (Object.hasOwn(NATIVE, token)) return [NATIVE[token], 0.9];
  }
  let m = PLACE.exec(text);
  if (m && !NOT_PLACE.has(m[1].toLowerCase())) return [m[1], 0.6];
  m = PLACE_CAP.exec(text);
  if (m && !NOT_PLACE.has(m[1].toLowerCase())) return [m[0], 0.5];
  m = SUFFIX.exec(text);
  return m ? [m[1], 0.5] : [null, 0];
}

function landmark(text: string): [string | null, number] {
  let m = AFTER.exec(text);
  if (m) {
    const before = m[1]?.toLowerCase();
    return before && !LANDMARK_STOP.has(before) && !VILLAGES.has(before) ? [`${m[1]} ${m[2]}`, 0.85] : [m[2], 0.75];
  }
  m = NEAR.exec(text);
  return m ? [m[1], 0.8] : [null, 0];
}

export function extract(chunks: Chunk[], a: Assessment): Extraction {
  const text = chunks.map((c) => c.text).join(". ");
  const said = new Set(words(text));
  const has = (s: string) => a.signals.includes(s);
  const speech = chunks.length ? chunks.reduce((n, c) => n + c.confidence, 0) / chunks.length : 0;
  const [place, placeSure] = village(text);
  const [spot, spotSure] = landmark(text);
  const onset = ONSET.exec(text);
  const count = COUNT.exec(text)?.[1].toLowerCase();
  const pregnancy = has("postpartum") ? "postpartum" : has("pregnancy") ? "pregnant" : "unknown";
  let age = has("newborn") ? "newborn" : (AGE.find(([, ws]) => [...ws].some((w) => said.has(w)))?.[0] ?? null);
  if (pregnancy !== "unknown" && (age === null || age === "child")) age = "adult"; // the child in "bachcha hua" is not the patient
  const flags = a.signals.filter((s) => RED_FLAGS.has(s) && !(s === "bleeding" && has("bleeding_stopped") && !has("postpartum")));
  const sure = (v: number) => round(Math.min(0.99, v * (0.5 + speech / 2)), 2);
  return {
    emergency_type: a.emergency_type,
    primary_complaint: a.level ? a.label : null,
    red_flags: flags,
    victim_count: count ? NUMBER[count] || Number(count) || 1 : 1,
    age_group: age,
    pregnancy_status: pregnancy,
    location_text: place,
    landmark: spot,
    time_since_onset: onset?.[0] ?? null,
    language: language(text),
    confidence: {
      emergency_type: a.emergency_type ? sure(0.95) : 0,
      red_flags: flags.length ? sure(0.95) : 0,
      victim_count: count ? sure(0.85) : 0.5,
      age_group: age ? sure(0.8) : 0,
      pregnancy_status: pregnancy !== "unknown" ? sure(0.95) : 0,
      location_text: sure(placeSure),
      landmark: sure(spotSure),
      time_since_onset: onset ? sure(0.75) : 0,
    },
  };
}

/** Questions to read out now. Each one is asked once per call. */
export function repairs(chunks: Chunk[], a: Assessment, x: Extraction, already: Set<string>, lang: Lang): Repair[] {
  const out: Repair[] = [];
  const prompts = scripts.prompts as Record<string, Text3>;
  const add = (key: string, kind: string, reason: string, phrase = "") => {
    if (already.has(key)) return;
    const t = prompts[kind];
    const fill = (s: string) => s.split("{phrase}").join(phrase);
    out.push({ key, kind, reason, text: { en: fill(t.en), hi: fill(t.hi), or: fill(t.or) }, lang });
  };
  const last = chunks.length - 1;
  if (last >= 0 && chunks[last].confidence < LOW_CONFIDENCE) add(`slow_repeat:${last}`, "slow_repeat", `Line ${last + 1} has low confidence`);
  if (a.level === "RED" && a.evidence.length) add(`readback:${a.primary_rule}`, "readback", "Confirm the red flag", a.evidence.map((e) => e.phrase).join(", "));
  if (a.signals.includes("unconscious") || a.signals.includes("fainted")) add("dtmf_conscious", "dtmf_conscious", "Check consciousness by keypad");
  if (chunks.length >= 3 && !x.landmark) add("landmark", "landmark", "No landmark yet");
  return out;
}
