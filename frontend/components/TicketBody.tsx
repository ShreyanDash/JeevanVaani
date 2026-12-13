import { isAnswer, lineText } from "@/lib/answers";
import { clock, dateTime, sentence, words } from "@/lib/format";
import { LANG_NAME } from "@/lib/speech";
import type { Detail } from "@/lib/types";
import { Card, Facts, LevelIcon, LevelTag, look } from "./ui";

/** Read-only call, shared by the incident page and the printable report. */
export function TicketBody({ d }: { d: Detail }) {
  const a = d.assessment;
  const x = d.extraction;
  const hidden = "Hidden for this role";
  return (
    <div className="flex flex-col gap-4">
      <div className={`rounded-card p-5 ${look(d.level).soft}`}>
        <div className="flex items-center gap-4">
          <LevelIcon level={d.level} />
          <div>
            <LevelTag level={d.level} />
            <p className="mt-1 text-meta font-bold">
              {d.id}, {words(d.status)}
            </p>
          </div>
        </div>
        <p className="mt-3">{a?.explanation}</p>
        {d.override && (
          <p className="mt-2 text-meta">
            {d.override.by} set {d.override.level} at {clock(d.override.at)}. The system {d.override.superseded ? "later said" : "said"} {d.system_level}.
          </p>
        )}
      </div>
      <Card title="What we know">
        <Facts
          rows={[
            ["Opened", dateTime(d.created_at)],
            ["Emergency", sentence(x?.emergency_type)],
            ["Danger signs", x?.red_flags.map(words).join(", ") || "None heard"],
            ["Pregnancy", sentence(x?.pregnancy_status)],
            ["Place", d.village],
            ["Landmark", d.location_masked ? hidden : d.landmark],
            ["Since when", x?.time_since_onset],
            ["Language", x?.language.mix.map((m) => `${LANG_NAME[m.lang]} ${Math.round(m.share * 100)}%`).join(", ")],
            ["Rules used", a?.rule_ids.join(", ")],
            [
              "Help sent",
              d.location_masked
                ? hidden
                : [d.assigned?.ambulance?.name, d.assigned?.facility?.name, d.assigned?.asha?.name].filter(Boolean).join(", ") || "Nobody yet",
            ],
            ...(d.closure
              ? ([["Closed", `${sentence(d.closure.outcome)}, ${dateTime(d.closure.at)}, by ${d.closure.by}`]] as [string, string][])
              : []),
          ]}
        />
      </Card>
      <Card title="Conversation">
        <div className="flex flex-col gap-2">
          {d.transcript.map((l) => (
            <div key={l.seq} className="rounded-2xl bg-raised px-4 py-2.5">
              {lineText(l)}
              <span className="block text-label text-muted">
                {l.stamp}, {isAnswer(l) ? "pressed a button" : `heard with ${Math.round(l.confidence * 100)}% confidence`}
                {l.flagged && ", marked as wrong"}
              </span>
            </div>
          ))}
        </div>
      </Card>
      {!!d.notes.length && (
        <Card title="Notes">
          {d.notes.map((n, i) => (
            <p key={i} className="border-b border-border py-2 last:border-b-0">
              {n.text}
              <span className="block text-label text-muted">
                {n.author}, {clock(n.ts)}
              </span>
            </p>
          ))}
        </Card>
      )}
      <Card title="Timeline">
        <ol className="flex flex-col gap-3">
          {d.timeline.map((e, i) => (
            <li key={i} className="border-l-4 border-accent-soft pl-3 text-meta">
              <span className="text-muted">
                {clock(e.ts)}, {e.actor}
              </span>
              <span className="block">{e.detail}</span>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
