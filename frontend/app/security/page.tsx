"use client";
import { useState, type ReactNode } from "react";
import { Check, EyeOff, History, MessageSquareOff, MicOff } from "lucide-react";
import { Shell } from "@/components/Shell";
import { Card, ErrorLine, Facts, Fold, ICON } from "@/components/ui";
import { ACCOUNTS, PERMISSIONS } from "@/lib/accounts";
import { api } from "@/lib/api";
import { dateTime, words } from "@/lib/format";
import { useAction, useApi, useSession } from "@/lib/hooks";
import type { Scripts } from "@/lib/types";

interface Audit {
  id: number;
  ts: string;
  actor: string;
  action: string;
  incident_id: string | null;
  detail: string | null;
}

function Pledge({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="card flex gap-4 p-5 lg:flex-col">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl tile">{icon}</span>
      <div>
        <h2 className="text-lg">{title}</h2>
        <p className="mt-1 text-meta text-muted">{children}</p>
      </div>
    </div>
  );
}

export default function Security() {
  const session = useSession();
  const { data, error } = useApi<Scripts>("/scripts");
  const canAudit = session.user?.permissions.includes("audit.view");
  const audit = useApi<Audit[]>(canAudit ? "/audit" : null, 15000);
  const [text, setText] = useState("mera naam Sunita hai, mera number 98765 43210");
  const [result, setResult] = useState<string | null>(null);
  const action = useAction();
  return (
    <Shell session={session} permission="security.view" title="Privacy">
      <p className="mb-4 text-muted">What the app keeps, and what it does not.</p>
      <ErrorLine>{error}</ErrorLine>
      {data && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Pledge icon={<MessageSquareOff {...ICON} />} title="Asks first">
              Nothing is written down until the caller agrees.
            </Pledge>
            <Pledge icon={<MicOff {...ICON} />} title="Keeps no audio">
              Your voice is never saved. On many phones, Google or the phone maker turns speech into text, and may use the internet for it.
            </Pledge>
            <Pledge icon={<EyeOff {...ICON} />} title="Hides personal details">
              Names, phone numbers and ID numbers are removed before saving. A name said in an unusual way can be missed.
            </Pledge>
            <Pledge icon={<History {...ICON} />} title="Records every look">
              Opening a call is written to a log that cannot be edited in the app.
            </Pledge>
          </div>

          <Card title="SMS to close family">
            <p className="text-muted">
              If you add close family, they get your name, what you said, the problem and your place when you ask for help. Their names and numbers stay on this device and are never sent to a team. The SMS
              goes through your mobile company, and the app cannot read your messages.
            </p>
          </Card>

          <Card title="Try hiding details">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void action.run(async () => setResult((await api<{ redacted: string }>("/redact/preview", { text })).redacted));
              }}
            >
              <textarea className="input" rows={2} aria-label="Text to check" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
              <button className="btn btn-primary mt-3 w-full sm:w-auto" disabled={action.busy}>
                Show what is saved
              </button>
              {result !== null && (
                <p className="mt-3 rounded-2xl bg-green-soft p-4 font-bold text-green-ink" role="status">
                  {result}
                </p>
              )}
              <ErrorLine>{action.error}</ErrorLine>
              <p className="mt-2 text-label text-muted">This test text is not saved.</p>
            </form>
          </Card>

          {canAudit && (
            <Card title="Activity">
              <ErrorLine>{audit.error}</ErrorLine>
              <div className="max-h-[440px] overflow-y-auto">
                {audit.data?.map((e) => (
                  <div key={e.id} className="flex items-baseline justify-between gap-3 border-b border-border py-2.5 last:border-b-0">
                    <p className="min-w-0">
                      <span className="font-bold">{e.actor}</span> {words(e.action)} {e.incident_id}
                      {e.detail && <span className="block break-words text-meta text-muted">{words(e.detail)}</span>}
                    </p>
                    <span className="shrink-0 text-label text-muted">{dateTime(e.ts).slice(5)}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Fold title="What is kept">
            <Facts
              rows={[
                ["Where", "On this device. With a team code, the same calls are also in an online database (Google Firebase, Singapore) and on every phone with that code."],
                ["How long", "Until you press Delete everything in Profile. Removing the app does not delete a team's calls."],
                ["Who can read it", "Anyone who can open this app here, and anyone with the team code. There is no password in this demo, so use made-up calls only."],
                ["Exact place", "Only when the caller presses Share my location. Then the team's dispatchers, ASHA workers and admins see it, and it stays with the call."],
                ["Map", "Map pictures come from OpenStreetMap, which can see which area is opened."],
              ]}
            />
          </Fold>
          <Fold title="What the caller hears">
            <p className="rounded-2xl bg-accent-soft p-4">{data.prompts.consent.en}</p>
            <p className="my-2 text-meta text-muted">If they say no:</p>
            <p className="rounded-2xl bg-raised p-4">{data.prompts.no_consent.en}</p>
          </Fold>
          <Fold title="Who can do what">
            <div className="relative overflow-x-auto">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    {ACCOUNTS.map(({ role, title }) => (
                      <th key={role} className="text-center">
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(PERMISSIONS).map(([p, roles]) => (
                    <tr key={p}>
                      <td className="whitespace-nowrap">{p.replace(/[._]/g, " ")}</td>
                      {ACCOUNTS.map(({ role }) => (
                        <td key={role} className="text-center">
                          {roles.includes(role) ? <Check {...ICON} aria-hidden={false} aria-label="Yes" className="inline text-green" /> : <span className="sr-only">No</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-meta text-muted">Callers see only the calls from their own phone. ASHA workers see only calls given to them. Auditors see the village, never the exact place.</p>
          </Fold>
        </div>
      )}
    </Shell>
  );
}
