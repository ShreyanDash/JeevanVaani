import type { Assessment, Evidence, Level, Text3 } from "../types";
import lexicon from "./data/lexicon.json";
import questions from "./data/questions.json";
import rules from "./data/rules.json";
import { TOKEN, normalise, round, stamp, words } from "./text";

/** Word matching and the written rules. Same behaviour as backend/app/triage.py, checked by tests/parity.ts. */
export interface Chunk {
  text: string;
  start_ms: number;
  end_ms: number;
  confidence: number;
  source?: string;
}
export type Predict = (text: string) => Record<string, number>;
type Signal = { phrases: string[]; negatable?: boolean; absorbs?: string[] };
type Hit = Evidence & { chunk: number };

export const ORDER = (l: Level | null) => (l ? { GREEN: 1, AMBER: 2, RED: 3 }[l] : 0);
const SIGNALS = lexicon.signals as Record<string, Signal>;
const NEGATIONS = new Set(lexicon.negation_words.map(normalise));
const BREAK = /[.,;:!?।॥]/u;

const INDEX = new Map<string, { phrase: string[]; signal: string }[]>();
for (const [signal, spec] of Object.entries(SIGNALS))
  for (const p of spec.phrases) {
    const phrase = words(p);
    INDEX.set(phrase[0], [...(INDEX.get(phrase[0]) || []), { phrase, signal }]);
  }
for (const entries of INDEX.values()) entries.sort((a, b) => b.phrase.length - a.phrase.length);

interface Token {
  norm: string;
  surface: string;
  chunk: number;
  clause: number;
}

function tokenise(chunks: Chunk[]): Token[] {
  const out: Token[] = [];
  let clause = 0;
  chunks.forEach((c, chunk) => {
    const text = c.text.normalize("NFC");
    let last = 0;
    for (const m of text.matchAll(TOKEN)) {
      if (BREAK.test(text.slice(last, m.index))) clause++;
      last = m.index + m[0].length;
      const norm = normalise(m[0]);
      if (norm) out.push({ norm, surface: m[0], chunk, clause });
    }
    if (BREAK.test(text.slice(last))) clause++;
  });
  return out;
}

function scan(chunks: Chunk[]): { signals: Map<string, Hit>; negated: string[]; count: number } {
  const toks = tokenise(chunks);
  const matches: { signal: string; start: number; end: number; phrase: string; negated: boolean }[] = [];
  toks.forEach((tok, i) => {
    const longest = new Set<string>();
    for (const { phrase, signal } of INDEX.get(tok.norm) || []) {
      if (longest.has(signal) || i + phrase.length > toks.length) continue;
      const window = toks.slice(i, i + phrase.length);
      // Phrases may continue into the next chunk, but never across punctuation.
      if (window[window.length - 1].clause !== tok.clause || window.some((t, k) => t.norm !== phrase[k])) continue;
      longest.add(signal);
      matches.push({ signal, start: i, end: i + phrase.length, phrase: window.map((t) => t.surface).join(" "), negated: false });
    }
  });

  // A negation inside a matched phrase ("hosh nahi") belongs to that phrase and negates nothing else.
  const owned = new Set<number>();
  for (const m of matches) for (let j = m.start; j < m.end; j++) if (NEGATIONS.has(toks[j].norm)) owned.add(j);
  const free = toks.flatMap((t, j) => (NEGATIONS.has(t.norm) && !owned.has(j) ? [j] : []));
  const span = lexicon.negation_window;
  for (const m of matches) {
    if (!SIGNALS[m.signal].negatable || toks.slice(m.start, m.end).some((t) => NEGATIONS.has(t.norm))) continue;
    m.negated = free.some((j) => {
      const near = (m.start - span <= j && j < m.start) || (m.end <= j && j < m.end + span);
      const anchor = j < m.start ? toks[m.start] : toks[m.end - 1];
      return near && toks[j].clause === anchor.clause && toks[j].chunk === anchor.chunk;
    });
  }

  // "chhoti si chot" is a minor cut, so it should not also count as an injury.
  const absorbed = new Set<number>();
  for (const a of matches)
    for (const other of SIGNALS[a.signal].absorbs || [])
      matches.forEach((b, k) => {
        if (b.signal === other && a.start <= b.start && b.end <= a.end) absorbed.add(k);
      });

  const signals = new Map<string, Hit>();
  const negated = new Set<string>();
  matches.forEach((m, k) => {
    if (absorbed.has(k)) return;
    if (m.negated) negated.add(m.signal);
    else if (!signals.has(m.signal)) {
      const chunk = toks[m.start].chunk;
      const start_ms = chunks[chunk].start_ms;
      signals.set(m.signal, { signal: m.signal, phrase: m.phrase, start_ms, stamp: stamp(start_ms), chunk });
    }
  });
  return { signals, negated: [...negated].filter((s) => !signals.has(s)).sort(), count: toks.length };
}

export const RULE_LEVELS: Record<string, Level> = Object.fromEntries(
  [...rules.rules, rules.model_escalation, rules.default].map((r) => [r.id, r.level as Level]),
);
export const RED_FLAGS = new Set<string>(
  rules.rules
    .filter((r) => r.level === "RED")
    .flatMap((r) => [...r.all_of, ...r.any_of])
    .filter((s) => s !== "postpartum" && s !== "pregnancy"),
);

export function evaluate(chunks: Chunk[], predict: Predict | null, version: string | null, final = false): Assessment {
  const found = scan(chunks);
  const has = (s: string) => found.signals.has(s);
  const matched = rules.rules.filter((r) => r.all_of.every(has) && (!r.any_of.length || r.any_of.some(has)) && !(r.none_of as string[]).some(has));
  let level: Level | null = null;
  let primary: { id: string; label: string; action: string; review: boolean } | null = null;
  let used = new Set<string>();
  let script = "general";
  let type: string | null = null;
  let ids = matched.map((r) => r.id);
  if (matched.length) {
    const top = Math.max(...matched.map((r) => ORDER(r.level as Level)));
    const rule = matched.find((r) => ORDER(r.level as Level) === top)!;
    [level, primary, script, type] = [rule.level as Level, rule, rule.script, rule.emergency_type];
    used = new Set<string>([...rule.all_of, ...rule.any_of]);
  } else if (found.count && (final || found.count >= rules.default.after_words)) {
    const rule = rules.default;
    [level, primary, script, type] = [rule.level as Level, rule, rule.script, rule.emergency_type];
    ids = [rule.id];
  }

  const score = predict && found.count ? round(predict(spoken(chunks).map((c) => c.text).join(" ")).RED, 4) : null;
  const esc = rules.model_escalation;
  const context = esc.context_signals.filter(has);
  if (level === esc.from_level && score !== null && score >= esc.threshold && context.length) {
    primary = esc;
    level = esc.level as Level;
    ids = [esc.id, ...ids];
    context.forEach((s) => used.add(s));
  }

  const out: Assessment = {
    level,
    primary_rule: primary?.id ?? null,
    label: primary?.label ?? "listening, no rule matched yet",
    rule_ids: ids,
    model_score: score,
    model_version: score !== null ? version : null,
    evidence: [...found.signals.values()].filter((e) => used.has(e.signal)).sort((a, b) => a.start_ms - b.start_ms || a.chunk - b.chunk),
    suggested_action: primary?.action ?? "Keep listening. Ask what happened.",
    script_id: script,
    emergency_type: type,
    human_review_required: !!primary && (primary.review || level === "RED"),
    rules_version: rules.version,
    lexicon_version: lexicon.version,
    signals: [...found.signals.keys()].sort(),
    negated: found.negated,
    latched: false,
    explanation: "",
  };
  out.explanation = explain(out);
  return out;
}

function explain(a: Assessment): string {
  if (!a.level) return "No rule has matched yet. Listening.";
  const parts = [`${a.level} — ${a.label}.`, `Rule ${a.primary_rule}.`];
  if (a.evidence.length) parts.push(`${a.evidence.map((e) => `"${e.phrase}" ${e.stamp}`).join(", ")}.`);
  parts.push(a.model_score !== null ? `Model severity ${round(a.model_score, 2).toFixed(2)}.` : "Model not available.");
  if (a.latched) parts.push("Level held: only a dispatcher can lower it.");
  if (a.human_review_required) parts.push("Human review required.");
  return parts.join(" ");
}

/** Never lowers a level inside a call. Keeps the decision that set it and refreshes everything else. */
export function latch(previous: Assessment | null, current: Assessment): Assessment {
  if (!previous || ORDER(current.level) >= ORDER(previous.level)) return current;
  const { level, primary_rule, label, evidence, suggested_action, script_id, emergency_type, human_review_required } = previous;
  const held: Assessment = {
    ...current,
    ...{ level, primary_rule, label, evidence, suggested_action, script_id, emergency_type, human_review_required },
    rule_ids: [...new Set([...previous.rule_ids, ...current.rule_ids])],
    latched: true,
  };
  return { ...held, explanation: explain(held) };
}

export type Answer = "yes" | "no" | "unsure";
type Question = { id: string; text: Text3; yes: string; no: string; skip: string[]; when: string[]; unless: string[]; red?: boolean; awake?: boolean };
export const QUESTIONS = questions.questions as Question[];

/** The fixed words the rules read for a pressed button. */
export const answerText = (q: Question, a: Answer): string => (a === "unsure" ? "not sure" : q[a]);

/** What the caller said or typed, without the pressed answers (source "q:<question>:<answer>"). */
export const spoken = <T extends Chunk>(chunks: T[]): T[] => chunks.filter((c) => !c.source?.startsWith("q:"));

/** The next danger question for the caller, or null. */
export function nextQuestion(a: Assessment | null, sources: string[]): Question | null {
  if (!a) return null;
  const answers = new Map(sources.filter((s) => s.startsWith("q:")).map((s) => s.split(":").slice(1, 3) as [string, string]));
  const heard = (s: string) => a.signals.includes(s);
  const denied = (s: string) => a.negated.includes(s);
  const awake = answers.get("awake") === "yes" || (denied("unconscious") && !heard("unconscious"));
  const unclear = a.level === null || a.primary_rule === "DEF-01";
  return (
    QUESTIONS.find((q) => {
      const always = q.when.includes("*");
      if (answers.has(q.id) || q.skip.some((s) => heard(s) || denied(s)) || q.unless.some(heard)) return false;
      if ((a.level === "RED" && !q.red) || (a.level === "GREEN" && always) || (q.awake !== undefined && q.awake !== awake)) return false;
      return always || q.when.some(heard) || (q.when.includes("none") && unclear);
    }) || null
  );
}
