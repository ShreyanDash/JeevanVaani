/** Plays the reference calls through the app's engine and compares every answer with the Python version's. Run: npm test */
import { deepStrictEqual } from "node:assert";
import { readFileSync } from "node:fs";
import dataset from "../lib/local/data/dataset.mjs";
import model from "../lib/local/data/model_v1.mjs";
import { extract, repairs } from "../lib/local/extract";
import { predictor, train } from "../lib/local/model";
import { redact } from "../lib/local/redact";
import { QUESTIONS, answerText, evaluate, latch, nextQuestion, type Answer, type Chunk } from "../lib/local/triage";
import type { Assessment } from "../lib/types";

const ref = JSON.parse(readFileSync(new URL("./reference.json", import.meta.url), "utf8"));
let failed = 0;
function same(name: string, got: unknown, want: unknown) {
  try {
    deepStrictEqual(got, want);
  } catch (e) {
    if (++failed <= 12) console.log(`DIFFERENT ${name}\n${(e as Error).message.split("\n").slice(0, 30).join("\n")}\n`);
  }
}
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

for (const [before, after] of ref.redact) same(`redact "${before}"`, redact(before), after);

const predict = predictor(model);
let lines = 0;
for (const call of ref.calls) {
  const chunks: Chunk[] = [];
  const asked = new Set<string>();
  let state: Assessment | null = null;
  for (const [i, [text, confidence]] of (call.lines as [string, number][]).entries()) {
    chunks.push({ text: redact(text), start_ms: i * 2500, end_ms: i * 2500 + 2000, confidence });
    state = latch(state, evaluate(chunks, predict, "v1", i === call.lines.length - 1));
    const fields = extract(chunks, state);
    const ask = repairs(chunks, state, fields, asked, call.lang);
    ask.forEach((r) => asked.add(r.key));
    const want = call.expect[i];
    delete want.assessment.word_count;
    same(`call "${call.lines.map((l: [string]) => l[0]).join(" | ")}" line ${i + 1}`, plain({ assessment: state, extraction: fields, repairs: ask }), want);
    lines++;
  }
}

let paths = 0;
for (const [text, want] of ref.asked)
  for (const [sources, level, rule, script, ask] of want as [string[], string, string, string, string | null][]) {
    const chunks: Chunk[] = [{ text, start_ms: 0, end_ms: 0, confidence: 0.95 }];
    let state = latch(null, evaluate(chunks, null, null));
    for (const source of sources) {
      const [, id, answer] = source.split(":");
      chunks.push({ text: answerText(QUESTIONS.find((q) => q.id === id)!, answer as Answer), start_ms: 0, end_ms: 0, confidence: 1, source });
      state = latch(state, evaluate(chunks, null, null));
    }
    same(`"${text}" ${sources.join(" ")}`, [state.level, state.primary_rule, state.script_id, nextQuestion(state, sources)?.id ?? null], [level, rule, script, ask]);
    paths++;
  }

const started = Date.now();
const v2 = await train("v2", ref.retrain.corrections);
const took = Date.now() - started;
const scores = predictor(v2);
const gap = Math.max(...dataset.test.map(([text], i) => Math.abs(scores(text).RED - ref.retrain.red[i])));
for (const part of ["model_only", "system"] as const)
  for (const [key, value] of Object.entries(v2.metrics[part])) same(`retrain ${part}.${key}`, value, ref.retrain.metrics[part][key]);
// scikit-learn stops a little before the best fit: with a stricter limit it lands within 0.00001 of this one.
if (gap > 0.01) {
  failed++;
  console.log(`DIFFERENT retrained model: the largest RED score gap is ${gap}`);
}
console.log(
  `${ref.redact.length} redactions, ${ref.calls.length} calls (${lines} lines), ${paths} question paths, retrained in ${took} ms with a largest score gap of ${gap.toFixed(6)}. ${failed} different.`,
);
process.exit(failed ? 1 : 0);
