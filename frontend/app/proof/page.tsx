"use client";
import { ChartNoAxesColumn, EyeOff, GraduationCap, HeartHandshake, Headset, Mic } from "lucide-react";
import { Shell } from "@/components/Shell";
import { Card, ErrorLine, Facts, Fold } from "@/components/ui";
import { pct } from "@/lib/format";
import { useApi, useSession } from "@/lib/hooks";
import { BUILD_LOG, DEMO_VIDEO_URL, LINKS, TEAM } from "@/lib/proof";
import type { Metrics } from "@/lib/types";

interface Stats {
  incidents: number;
  red: number;
  median_time_to_red_s: number | null;
  corrections: number;
  models: { id: string; active: boolean; system: Metrics }[];
}

const STEPS = [
  [Mic, "The caller speaks", "In Odia, Hindi, English or a mix, after agreeing."],
  [EyeOff, "Personal details are hidden", "Names and numbers are removed before anything is saved."],
  [ChartNoAxesColumn, "Rules set the level", "RED, AMBER or GREEN, with the words that caused it. A small model can raise AMBER to RED for a check."],
  [Headset, "A dispatcher decides", "They confirm or change the level and send help."],
  [HeartHandshake, "The ASHA worker goes", "They see the task, the place and the next step."],
  [GraduationCap, "The system learns", "Corrections train a new version, tested against the old one."],
] as const;

export default function About() {
  const session = useSession();
  const { data: m, error } = useApi<Stats>("/stats");
  return (
    <Shell session={session} title="About">
      <div className="mx-auto flex max-w-[640px] flex-col gap-4">
        <div>
          <p className="text-muted">It turns a phone call into a clear emergency task in seconds. Every call, place and worker in this demo is made up.</p>
        </div>
        <ErrorLine>{error}</ErrorLine>
        <Card title="How it works">
          <ol className="flex flex-col gap-4">
            {STEPS.map(([Icon, title, text]) => (
              <li key={title} className="flex gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl tile">
                  <Icon aria-hidden size={20} />
                </span>
                <span>
                  <span className="block font-extrabold">{title}</span>
                  <span className="text-meta text-muted">{text}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
        {m && (
          <>
            <Card title="Test results">
              {m.models.map((v) => (
                <div key={v.id} className="mb-4 last:mb-0">
                  <p className="font-extrabold">
                    {v.id}
                    {v.active && ", in use"}
                  </p>
                  <Facts
                    rows={[
                      ["RED calls caught", pct(v.system.red_recall)],
                      ["RED alarms that were right", pct(v.system.red_precision)],
                      ["GREEN calls raised by mistake", String(v.system.green_escalations)],
                    ]}
                  />
                </div>
              ))}
              <p className="mt-2 text-meta text-muted">Measured on made-up test calls, never on real ones.</p>
            </Card>
            <Card title="In this app">
              <Facts
                rows={[
                  ["Calls", String(m.incidents)],
                  ["RED calls", String(m.red)],
                  ["Speech before RED, middle value", m.median_time_to_red_s === null ? "No RED call yet" : `${m.median_time_to_red_s} s`],
                  ["Corrections", String(m.corrections)],
                ]}
              />
            </Card>
          </>
        )}
        <Card title="Team">
          {TEAM.length ? TEAM.map((t) => <p key={t.name}>{`${t.name}, ${t.role}`}</p>) : <p className="text-muted">The team has not been added yet.</p>}
          {DEMO_VIDEO_URL ? (
            <a className="btn btn-soft mt-3" href={DEMO_VIDEO_URL} target="_blank" rel="noreferrer">
              Watch the demo
            </a>
          ) : (
            <p className="text-muted">The demo video has not been recorded yet.</p>
          )}
          {LINKS.map((l) => (
            <a key={l.url} className="btn btn-soft mt-3 flex" href={l.url} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          ))}
        </Card>
        <Fold title="Build log">
          {BUILD_LOG.map(([date, what]) => (
            <p key={what} className="border-b border-border py-2 text-meta last:border-b-0">
              <span className="block text-muted">{date}</span>
              {what}
            </p>
          ))}
        </Fold>
      </div>
    </Shell>
  );
}
