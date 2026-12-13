"use client";
import { useCallback, useState } from "react";
import { Check, HandHelping, ListTodo, MapPin, Mic, Navigation, Square } from "lucide-react";
import { DutyCard } from "@/components/Duty";
import { ExactPlace } from "@/components/HelpCard";
import { Shell } from "@/components/Shell";
import { Empty, ErrorLine, ICON, LevelIcon, LevelTag, Sheet, look } from "@/components/ui";
import { api } from "@/lib/api";
import { clock, sentence } from "@/lib/format";
import { useAction, useApi, useLive, useSession } from "@/lib/hooks";
import { useLang } from "@/lib/prefs";
import { useSpeech } from "@/lib/speech";
import type { Summary } from "@/lib/types";

const STEPS: [status: string, done: string, next: string][] = [
  ["en_route", "On the way", "I am on my way"],
  ["on_scene", "With the patient", "I am with the patient"],
  ["patient_moved", "Patient moved", "Patient has been moved"],
  ["handed_over", "Handed over", "Patient handed over"],
];
const RANK: Record<string, number> = { RED: 3, AMBER: 2, GREEN: 1 };

export default function Field() {
  const session = useSession();
  const { data, error, reload } = useApi<Summary[]>(session.user ? "/incidents" : null, 15000);
  const action = useAction();
  const [lang] = useLang();
  const [talking, setTalking] = useState<string | null>(null);
  const [voice, setVoice] = useState("");
  useLive(() => void reload());

  const setStatus = (i: Summary, status: string) => void action.run(() => api(`/incidents/${i.id}/field-update`, { status }));

  const speech = useSpeech(useCallback((t: string) => setVoice((v) => `${v} ${t}`.trim()), []));
  const list = (data || []).filter((i) => i.status !== "closed").sort((a, b) => (RANK[b.level || ""] || 0) - (RANK[a.level || ""] || 0) || b.id.localeCompare(a.id));

  const stopTalking = () => {
    speech.stop();
    setTalking(null);
    setVoice("");
  };

  return (
    <Shell session={session} permission="field.update" title={session.user?.role === "asha" ? "Your tasks" : "Field tasks"}>
      <div className="mx-auto max-w-[560px]">
        <ErrorLine>{error || action.error}</ErrorLine>
        <DutyCard role={session.user?.role} />
        {list.map((i) => {
          const at = STEPS.findIndex(([s]) => s === i.status);
          const next = STEPS[at + 1];
          return (
            <article key={i.id} className="card mb-4 overflow-hidden">
              <div className={`flex items-start gap-4 p-5 ${look(i.level).soft}`}>
                <LevelIcon level={i.level} className="h-14 w-14" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <LevelTag level={i.level} />
                    <span className="text-label text-muted">{clock(i.created_at).slice(0, 5)}</span>
                  </div>
                  <p className="mt-1.5 text-lg font-extrabold leading-snug">{sentence(i.label)}</p>
                  <p className="mt-1 flex items-center gap-1">
                    <MapPin aria-hidden size={16} className="shrink-0" />
                    {[i.village, i.landmark].filter(Boolean).join(", ") || "Place not known. Ask the dispatcher."}
                  </p>
                  <ExactPlace metres={i.exact_m} />
                </div>
              </div>
              <div className="p-5">
                <ol className="mb-1 flex gap-1.5" aria-label="Progress">
                  {STEPS.map(([s, done], n) => (
                    <li key={s} className="flex-1">
                      <button
                        type="button"
                        aria-label={`Set to: ${done}`}
                        aria-current={n === at ? "step" : undefined}
                        className="flex h-8 w-full items-center"
                        onClick={() => setStatus(i, s)}
                      >
                        <span className={`h-2.5 w-full rounded-full ${n <= at ? "bg-accent" : "bg-border"}`} />
                      </button>
                    </li>
                  ))}
                </ol>
                <p className="mb-4 flex items-center gap-1.5 font-bold">
                  {at >= 0 && <Check {...ICON} className="text-accent" />}
                  {i.status === "needs_help" ? "You asked for help" : at >= 0 ? STEPS[at][1] : "Waiting for you to start"}
                </p>
                {next && (
                  <button type="button" className="btn btn-primary min-h-[56px] w-full text-lg" onClick={() => setStatus(i, next[0])}>
                    {next[2]}
                  </button>
                )}
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {i.lat && i.lng && (
                    <a className="btn btn-soft px-3" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}`}>
                      <Navigation {...ICON} /> Directions
                    </a>
                  )}
                  <button
                    type="button"
                    className={`btn btn-soft px-3 ${i.lat && i.lng ? "" : "col-span-2"}`}
                    onClick={() => {
                      setTalking(i.id);
                      setVoice("");
                      if (speech.supported) void speech.start(lang);
                    }}
                  >
                    <Mic {...ICON} /> Voice note
                  </button>
                  <button type="button" className="btn btn-danger col-span-2" onClick={() => setStatus(i, "needs_help")}>
                    <HandHelping {...ICON} /> I need help
                  </button>
                </div>
              </div>
            </article>
          );
        })}
        {!list.length && (
          <div className="card">
            <Empty icon={ListTodo}>No tasks right now. They show up here when the dispatcher sends you to a patient.</Empty>
          </div>
        )}
      </div>
      <Sheet open={!!talking} onClose={stopTalking} title="Voice note">
        <div className="flex justify-center py-3">
          <button
            type="button"
            disabled={speech.supported === false}
            aria-label={speech.active ? "Stop" : "Speak"}
            onClick={() => (speech.active ? speech.stop() : void speech.start(lang))}
            className={`relative isolate flex h-24 w-24 items-center justify-center rounded-full disabled:opacity-40 ${speech.active ? "listening bg-accent text-on-accent" : "bg-accent-soft text-accent"}`}
          >
            {speech.active ? <Square aria-hidden size={32} /> : <Mic aria-hidden size={38} />}
          </button>
        </div>
        <p className="mb-3 text-center text-meta text-muted">{speech.active ? "Listening. Press to stop." : "Check the words, then send."}</p>
        <textarea
          className="input"
          aria-label="Voice note text"
          placeholder="Speak, or type here"
          rows={4}
          maxLength={2000}
          value={speech.partial ? `${voice} ${speech.partial}`.trim() : voice}
          onChange={(e) => setVoice(e.target.value)}
        />
        <ErrorLine>{speech.error || action.error}</ErrorLine>
        <button
          type="button"
          className="btn btn-primary mt-3 w-full"
          disabled={!voice.trim() || speech.active}
          onClick={() => {
            void action.run(() => api(`/incidents/${talking}/note`, { text: voice.trim(), kind: "voice" })).then((ok) => ok && stopTalking());
          }}
        >
          Send note
        </button>
      </Sheet>
    </Shell>
  );
}
