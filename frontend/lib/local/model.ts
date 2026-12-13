import type { Assessment, Level, Metrics, ModelVersion } from "../types";
import { round } from "./text";
import { ORDER, evaluate as triage, latch, type Chunk, type Predict } from "./triage";

/** The small text model: scoring, testing and retraining on the phone. Same method as backend/app/ml/model.py. */
export interface Weights {
  classes: Level[];
  vocabulary: Record<string, number>;
  idf: number[];
  coef: number[][];
  intercept: number[];
}
export interface Artefact extends Weights {
  version: string;
  metrics: ModelVersion["metrics"];
  training: ModelVersion["training"];
}
type Labelled = { text: string; label: Level };

/** Character groups of 2 to 5 inside each word, with a space on both sides of the word. */
function grams(text: string): string[] {
  const out: string[] = [];
  for (const word of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    const w = Array.from(` ${word} `);
    for (let n = 2; n <= 5; n++) {
      let offset = 0;
      out.push(w.slice(0, n).join(""));
      while (offset + n < w.length) {
        offset++;
        out.push(w.slice(offset, offset + n).join(""));
      }
      if (!offset) break; // a short word counts once
    }
  }
  return out;
}

type Sparse = [index: number, weight: number][];
function vector(text: string, vocabulary: Map<string, number>, idf: number[]): Sparse {
  const counts = new Map<number, number>();
  for (const g of grams(text)) {
    const i = vocabulary.get(g);
    if (i !== undefined) counts.set(i, (counts.get(i) || 0) + 1);
  }
  const row: Sparse = [...counts].map(([i, n]) => [i, (1 + Math.log(n)) * idf[i]]);
  const norm = Math.sqrt(row.reduce((s, [, w]) => s + w * w, 0)) || 1;
  return row.map(([i, w]) => [i, w / norm]);
}

function softmax(scores: number[]): number[] {
  const top = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - top));
  const total = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / total);
}

export function predictor(m: Weights): Predict {
  const vocabulary = new Map(Object.entries(m.vocabulary));
  return (text) => {
    const row = vector(text, vocabulary, m.idf);
    const p = softmax(m.coef.map((c, k) => row.reduce((s, [i, w]) => s + w * c[i], m.intercept[k])));
    return Object.fromEntries(m.classes.map((c, k) => [c, p[k]]));
  };
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** L-BFGS. The problem has one lowest point, so any solver that converges gives the same model. */
async function minimise(f: (x: Float64Array, grad: Float64Array) => number, size: number): Promise<Float64Array> {
  let x = new Float64Array(size);
  let g = new Float64Array(size);
  let fx = f(x, g);
  const past: { s: Float64Array; y: Float64Array; rho: number }[] = []; // newest first
  for (let step = 0; step < 500; step++) {
    if (step % 4 === 0) await new Promise((done) => setTimeout(done)); // lets the screen stay alive on slow phones
    if (g.reduce((m, v) => Math.max(m, Math.abs(v)), 0) < 1e-4) break;
    const d = g.map((v) => -v);
    const alphas = past.map(({ s, y, rho }) => {
      const alpha = rho * dot(s, d);
      for (let i = 0; i < size; i++) d[i] -= alpha * y[i];
      return alpha;
    });
    if (past.length) {
      const scale = 1 / (past[0].rho * dot(past[0].y, past[0].y));
      for (let i = 0; i < size; i++) d[i] *= scale;
    }
    for (let k = past.length - 1; k >= 0; k--) {
      const { s, y, rho } = past[k];
      const change = alphas[k] - rho * dot(y, d);
      for (let i = 0; i < size; i++) d[i] += change * s[i];
    }
    const slope = dot(g, d);
    let t = past.length ? 1 : 1 / Math.max(1, Math.sqrt(dot(g, g)));
    let next = x;
    let gNext = g;
    let fNext = fx;
    for (let tries = 0; tries < 40; tries++, t /= 2) {
      next = new Float64Array(size);
      for (let i = 0; i < size; i++) next[i] = x[i] + t * d[i];
      gNext = new Float64Array(size);
      fNext = f(next, gNext);
      if (fNext <= fx + 1e-4 * t * slope) break;
    }
    if (fNext >= fx) break;
    const s = new Float64Array(size);
    const y = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      s[i] = next[i] - x[i];
      y[i] = gNext[i] - g[i];
    }
    const sy = dot(s, y);
    if (sy > 1e-12) past.unshift({ s, y, rho: 1 / sy });
    if (past.length > 10) past.pop();
    [x, g, fx] = [next, gNext, fNext];
  }
  return x;
}

const CLASSES: Level[] = ["AMBER", "GREEN", "RED"];
const STRENGTH = 4; // scikit-learn's C

async function fit(rows: Labelled[]): Promise<Weights> {
  const seen = new Map<string, number>();
  for (const r of rows) for (const g of new Set(grams(r.text))) seen.set(g, (seen.get(g) || 0) + 1);
  const terms = [...seen.keys()].sort();
  const vocabulary = new Map(terms.map((t, i) => [t, i]));
  const idf = terms.map((t) => Math.log((1 + rows.length) / (1 + (seen.get(t) || 0))) + 1);
  const x = rows.map((r) => vector(r.text, vocabulary, idf));
  const y = rows.map((r) => CLASSES.indexOf(r.label));
  const n = terms.length;
  const K = CLASSES.length;
  const balance = CLASSES.map((_, k) => rows.length / (K * y.filter((v) => v === k).length));

  const w = await minimise((p, grad) => {
    let loss = 0;
    for (let i = 0; i < n * K; i++) {
      loss += p[i] * p[i] * 0.5;
      grad[i] = p[i];
    }
    x.forEach((row, r) => {
      const probs = softmax(CLASSES.map((_, k) => row.reduce((s, [i, v]) => s + v * p[k * n + i], p[K * n + k])));
      const weight = STRENGTH * balance[y[r]];
      loss -= weight * Math.log(Math.max(probs[y[r]], 1e-300));
      for (let k = 0; k < K; k++) {
        const e = weight * (probs[k] - (k === y[r] ? 1 : 0));
        for (const [i, v] of row) grad[k * n + i] += e * v;
        grad[K * n + k] += e;
      }
    });
    return loss;
  }, n * K + K);

  const six = (v: number) => Number(v.toFixed(6));
  return {
    classes: CLASSES,
    vocabulary: Object.fromEntries(vocabulary),
    idf: idf.map(six),
    coef: CLASSES.map((_, k) => Array.from(w.subarray(k * n, (k + 1) * n), six)),
    intercept: Array.from(w.subarray(K * n), six),
  };
}

type Pair = [truth: Level, said: Level];
const LABELS: Level[] = ["RED", "AMBER", "GREEN"];
function summary(pairs: Pair[], withheld: Pair[]): Metrics {
  const count = (t: Level, p: Level) => pairs.filter(([a, b]) => a === t && b === p).length;
  const confusion = Object.fromEntries(LABELS.map((t) => [t, Object.fromEntries(LABELS.map((p) => [p, count(t, p)]))])) as Metrics["confusion"];
  const red = LABELS.reduce((s, p) => s + confusion.RED[p], 0);
  const said = LABELS.reduce((s, t) => s + confusion[t].RED, 0);
  const hit = confusion.RED.RED;
  return {
    red_recall: round(hit / red, 4),
    red_precision: said ? round(hit / said, 4) : 0,
    red_false_negative_rate: round(1 - hit / red, 4),
    accuracy: round(LABELS.reduce((s, l) => s + confusion[l][l], 0) / pairs.length, 4),
    green_escalations: confusion.GREEN.AMBER + confusion.GREEN.RED,
    withheld_family_recall: withheld.length ? round(withheld.filter(([, p]) => p === "RED").length / withheld.length, 4) : null,
    confusion,
    n: pairs.length,
  };
}

const WORDS_PER_SECOND = 2.5;
/** Plays a test call clause by clause, as a live call arrives. */
function play(text: string, predict: Predict, version: string): [Level, number | null] {
  const chunks: Chunk[] = [];
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  let said = 0;
  let state: Assessment | null = null;
  let redAt: number | null = null;
  for (const [i, part] of parts.entries()) {
    const start_ms = Math.trunc((said / WORDS_PER_SECOND) * 1000);
    said += part.split(/\s+/).length;
    chunks.push({ text: part, start_ms, end_ms: start_ms, confidence: 0.9 });
    state = latch(state, triage(chunks, predict, version, i === parts.length - 1));
    if (redAt === null && ORDER(state.level) === 3) redAt = said / WORDS_PER_SECOND;
  }
  return [state?.level || "AMBER", redAt];
}

export function median(values: number[]): number | null {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length ? (v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2) : null;
}

/** Trains on the made-up base calls, the prepared corrections and the corrections made in this app, then tests the result. */
export async function train(version: string, corrections: Labelled[]): Promise<Artefact> {
  const { default: data } = await import("./data/dataset.mjs");
  const rows = [...data.train, ...data.feedback_seed].map(([text, label]) => ({ text, label }));
  const weights = await fit([...rows, ...corrections]);
  const predict = predictor(weights);
  const only: Pair[] = [];
  const system: Pair[] = [];
  const times: number[] = [];
  for (const [text, label] of data.test) {
    const p = predict(text);
    only.push([label, CLASSES.reduce((a, b) => (p[b] > p[a] ? b : a))]);
    const [level, seconds] = play(text, predict, version);
    system.push([label, level]);
    if (label === "RED" && seconds !== null) times.push(seconds);
  }
  const held = (pairs: Pair[]) => pairs.filter((_, i) => data.test[i][2]);
  const middle = median(times);
  return {
    version,
    ...weights,
    metrics: {
      model_only: summary(only, held(only)),
      system: { ...summary(system, held(system)), median_time_to_red_s: middle === null ? null : round(middle, 1) },
    },
    training: {
      base: data.train.length,
      feedback_seed: data.feedback_seed.length,
      live_corrections: corrections.length,
      total: rows.length + corrections.length,
      trainer: "on this phone",
    },
  };
}
