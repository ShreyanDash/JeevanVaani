"use client";
import { GraduationCap, RefreshCw } from "lucide-react";
import { Shell } from "@/components/Shell";
import { Card, Empty, ErrorLine, Facts, Fold, ICON, LevelTag } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, pct } from "@/lib/format";
import { useAction, useApi, useLive, useSession } from "@/lib/hooks";
import type { Level, Metrics, ModelVersion } from "@/lib/types";

interface Models {
  versions: ModelVersion[];
  dataset: { splits: Record<string, Record<string, number>> };
}
interface Feedback {
  id: number;
  incident_id: string | null;
  text: string;
  system_level: Level | null;
  corrected_level: Level;
  used_in: string | null;
  ts: string;
}
const ABOUT = [
  ["How it works", "It looks at small groups of letters and gives each level a score. The written rules always come first."],
  ["What it is for", "Asking a dispatcher to look again: it can raise AMBER to RED, and it can never lower a call."],
  ["What it must not do", "Diagnose, or decide anything without a person."],
  ["Data", "Only made-up calls in Odia, Hindi and English. It has never been tested on real calls."],
];

const LEVELS: Level[] = ["RED", "AMBER", "GREEN"];
const ROWS: [label: string, get: (m: Metrics) => string][] = [
  ["RED calls caught", (m) => pct(m.red_recall)],
  ["RED calls missed", (m) => pct(m.red_false_negative_rate)],
  ["RED alarms that were right", (m) => pct(m.red_precision)],
  ["New phrases caught", (m) => pct(m.withheld_family_recall)],
  ["GREEN calls raised by mistake", (m) => String(m.green_escalations)],
  ["All levels right", (m) => pct(m.accuracy)],
  ["Speech before RED, middle value", (m) => (m.median_time_to_red_s ? `${m.median_time_to_red_s} s` : "")],
];

function Matrix({ m, title }: { m: Metrics; title: string }) {
  return (
    <table className="w-full text-meta">
      <caption className="py-2 text-left font-extrabold">{title}</caption>
      <thead>
        <tr className="border-y border-border text-muted">
          <th className="px-1.5 py-1.5 text-left font-normal">True level</th>
          {LEVELS.map((l) => (
            <th key={l} className="px-1.5 py-1.5 text-right font-normal">
              Said {l}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {LEVELS.map((t) => (
          <tr key={t} className="border-b border-border">
            <th className="px-1.5 py-1.5 text-left">
              {t}
            </th>
            {LEVELS.map((p) => (
              <td key={p} className={`px-1.5 py-1.5 text-right tabular-nums ${t === p ? "" : m.confusion[t][p] ? "bg-red-soft font-bold" : "text-muted"}`}>
                {m.confusion[t][p]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Admin() {
  const session = useSession();
  const on = !!session.user;
  const manage = session.user?.permissions.includes("models.manage");
  const models = useApi<Models>(on ? "/models" : null, 30000);
  const feedback = useApi<Feedback[]>(on ? "/feedback" : null, 15000);
  const action = useAction();
  useLive(() => void Promise.all([models.reload(), feedback.reload()]));
  const versions = models.data?.versions || [];
  const active = versions.find((v) => v.active);
  const first = versions[0];
  const compare = [first, versions.length > 1 ? (active && active !== first ? active : versions[versions.length - 1]) : undefined].filter((v): v is ModelVersion => !!v);

  const waiting = (feedback.data || []).filter((f) => !f.used_in).length;
  return (
    <Shell session={session} permission="models.view" title="Learning">
      <p className="mb-4 text-muted">When a dispatcher corrects a call, the system learns from it.</p>
      <ErrorLine>{action.error || models.error || feedback.error}</ErrorLine>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="RED calls caught in testing">
            <div className="flex flex-col gap-4">
              {compare.map((v) => {
                const value = v.metrics.system.red_recall;
                return (
                  <div key={v.id}>
                    <div className="flex items-baseline justify-between">
                      <span className="font-bold">
                        Version {v.number}
                        {v.active && <span className="ml-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-label text-accent">In use</span>}
                      </span>
                      <span className="text-display font-extrabold">{pct(value)}</span>
                    </div>
                    <div className="mt-1 h-3 overflow-hidden rounded-full bg-raised">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${value * 100}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 text-meta text-muted">
              Measured on {first?.metrics.system.n} made-up test calls. Missed RED calls stayed AMBER or GREEN, so a person must always check.
            </p>
            {manage && (
              <button
                type="button"
                className="btn btn-primary mt-4 w-full"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await api("/models/retrain", {});
                    await Promise.all([models.reload(), feedback.reload()]);
                  })
                }
              >
                <RefreshCw {...ICON} className={action.busy ? "animate-spin" : ""} /> {action.busy ? "Learning" : waiting ? `Learn from ${waiting} new ${waiting === 1 ? "correction" : "corrections"}` : "Train again"}
              </button>
            )}
          </Card>
          <Card title="Versions">
            {[...versions].reverse().map((v) => (
              <div key={v.id} className="flex items-center gap-3 border-b border-border py-3 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">Version {v.number}</p>
                  <p className="text-meta text-muted">
                    {dateTime(v.trained_at).slice(0, -3)}, {v.training.base} made-up examples{v.training.feedback_seed ? `, ${v.training.feedback_seed} prepared corrections` : ""}, {v.training.live_corrections} made in this app
                  </p>
                </div>
                {v.active ? (
                  <span className="text-meta font-bold text-accent">In use</span>
                ) : (
                  manage && (
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(async () => {
                          await api(`/models/${v.id}/activate`, {});
                          await models.reload();
                        })
                      }
                    >
                      Use this
                    </button>
                  )
                )}
              </div>
            ))}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="Corrections">
            {feedback.data?.map((f) => (
              <div key={f.id} className="border-b border-border py-3 last:border-b-0">
                <div className="flex items-center gap-2 text-meta text-muted">
                  <LevelTag level={f.system_level} /> to <LevelTag level={f.corrected_level} />
                  <span className="ml-auto">{f.used_in ? `Learned in ${f.used_in}` : "Not learned yet"}</span>
                </div>
                <p className="mt-2">{f.text}</p>
              </div>
            ))}
            {!feedback.data?.length && <Empty icon={GraduationCap}>No corrections yet. Change the level of a call to add one.</Empty>}
          </Card>
          <Fold title="All test numbers">
            <div className="relative overflow-x-auto">
              <table className="grid-table tabular-nums">
                <thead>
                  <tr>
                    <th>Rules and model together</th>
                    {compare.map((v) => (
                      <th key={v.id} className="text-right">
                        {v.id}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(([label, get]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      {compare.map((v) => (
                        <td key={v.id} className="text-right font-bold">
                          {get(v.metrics.system)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <td>RED calls caught by the model alone</td>
                    {compare.map((v) => (
                      <td key={v.id} className="text-right font-bold">
                        {pct(v.metrics.model_only.red_recall)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            {compare.map((v) => (
              <Matrix key={v.id} m={v.metrics.system} title={`Version ${v.number}: true level against answer`} />
            ))}
          </Fold>
          <Fold title="About the model and its data">
            <div className="flex flex-col gap-3 text-meta">
              {ABOUT.map(([k, v]) => (
                <div key={k}>
                  <p className="font-extrabold">{k}</p>
                  <p>{v}</p>
                </div>
              ))}
            </div>
            {models.data && (
              <div className="mt-3">
                <Facts
                  rows={Object.entries(models.data.dataset.splits).map(([name, n]): [string, string] => [
                    `Data: ${name.replace("_", " ")}`,
                    `${n.total} made-up calls (${LEVELS.map((l) => `${n[l]} ${l}`).join(", ")})`,
                  ])}
                />
                <p className="mt-3 text-meta text-muted">
                  Phrases about vision going dark in pregnancy were left out of the first training on purpose. Version 1 misses them, and a dispatcher has to correct it.
                </p>
              </div>
            )}
          </Fold>
        </div>
      </div>
    </Shell>
  );
}
