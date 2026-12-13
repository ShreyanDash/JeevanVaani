"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Ambulance, ArrowLeft, Building2, Ellipsis, FileText, Flag, HeartHandshake, MapPin, Phone, PhoneOff, Send, ThumbsDown, Volume2 } from "lucide-react";
import Link from "next/link";
import MapView, { type Pin } from "@/components/MapView";
import { ExactPlace } from "@/components/HelpCard";
import { Shell } from "@/components/Shell";
import { Card, Empty, ErrorLine, Facts, Fold, ICON, LevelIcon, LevelTag, Sheet, Toast, look } from "@/components/ui";
import { isAnswer, lineText } from "@/lib/answers";
import { api } from "@/lib/api";
import { clock, sentence, words } from "@/lib/format";
import { useAction, useApi, useLive, useQuery, useSession } from "@/lib/hooks";
import { LANG_NAME, speak } from "@/lib/speech";
import type { Detail, Lang, Level, Picks, Recommendation, Resources, Scripts } from "@/lib/types";

const KEYS: Record<string, Level> = { "1": "RED", "2": "AMBER", "3": "GREEN" };
const RANK: Record<Level, number> = { RED: 3, AMBER: 2, GREEN: 1 };
const OUTCOMES = [
  ["handed_over", "Handed over at the facility"],
  ["treated_on_scene", "Treated on scene"],
  ["referred", "Referred"],
  ["no_contact", "No contact"],
  ["false_positive", "False positive"],
];
type Mode = null | "assign" | "close" | "edit" | "more";
type Tab = "now" | "talk" | "details";
const TABS: [Tab, string][] = [
  ["now", "Now"],
  ["talk", "Conversation"],
  ["details", "Details"],
];

export default function Console() {
  const session = useSession();
  const query = useQuery();
  const id = query?.get("id") || null;
  const on = !!session.user && !!id;
  const inc = useApi<Detail>(on ? `/incidents/${id}` : null, 8000);
  const d = inc.data;
  const open = !!d && d.status !== "closed";
  // Asked for again whenever the place, level or type changes, because the best resources change with them.
  const recKey = d ? `${d.level}|${d.village}|${d.lat}|${d.emergency_type}|${d.status}` : "";
  const rec = useApi<Recommendation>(on ? `/incidents/${id}/recommendation` : null);
  const resources = useApi<Resources>(on ? "/resources" : null);
  const scripts = useApi<Scripts>("/scripts");
  const action = useAction();
  const { run } = action;
  const [tab, setTab] = useState<Tab>("now");
  const [mode, setMode] = useState<Mode>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [lower, setLower] = useState<Level | null>(null);
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("handed_over");
  const [place, setPlace] = useState({ village: "", landmark: "" });
  const [scriptId, setScriptId] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);

  // Messages go away by themselves, except the one that waits for a second press.
  useEffect(() => {
    if (!message || lower) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message, lower]);

  const reload = inc.reload;
  useLive(() => void reload());
  const reloadRec = rec.reload;
  useEffect(() => {
    if (recKey) void reloadRec();
  }, [recKey, reloadRec]);
  const act = useCallback(
    (fn: () => Promise<unknown>, done?: string) =>
      run(async () => {
        await fn();
        await reload();
        if (done) setMessage(done);
      }),
    [run, reload],
  );

  const setLevel = useCallback(
    (level: Level) => {
      if (!open || !d) return;
      // Lowering a call needs a second press, so one wrong key cannot hide an emergency.
      if (d.level && RANK[level] < RANK[d.level] && lower !== level) {
        setLower(level);
        setMessage(`Press ${level} again to lower this call from ${d.level}`);
        return;
      }
      setLower(null);
      void act(
        async () => {
          const out = await api<{ feedback_id: number | null }>("/dispatcher/override", { incident_id: d.id, level });
          setMessage(out.feedback_id ? `Set to ${level}. The system will learn from this.` : `${level} confirmed`);
        },
      );
    },
    [act, d, lower, open],
  );

  const startAssign = useCallback(() => {
    if (!open || !rec.data?.ready) {
      setMessage(rec.data?.reason || "Recommendations are not ready.");
      return;
    }
    setPicks({ ...rec.data.recommended });
    setMode("assign");
  }, [open, rec.data]);

  const confirmAssign = useCallback(() => {
    const body = Object.fromEntries(Object.entries(picks).filter(([, v]) => v));
    void act(() => api(`/incidents/${id}/assign`, body), "Help is on the way").then((ok) => ok && setMode(null));
  }, [act, id, picks]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (e.key === "Escape") {
        if (typing) el.blur();
        if (mode || lower) {
          setMode(null);
          setLower(null);
          setMessage(null);
        } else if (!typing && open) {
          setMode("close");
        }
        return;
      }
      if (typing || mode || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (KEYS[e.key]) {
        e.preventDefault();
        setLevel(KEYS[e.key]);
      } else if (e.key === "/") {
        e.preventDefault();
        setTab("details");
        setTimeout(() => noteBox.current?.focus(), 0);
      } else if (e.key === "Enter" && el.tagName !== "BUTTON" && el.tagName !== "A") {
        e.preventDefault();
        startAssign();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [lower, mode, open, setLevel, startAssign]);

  const a = d?.assessment;
  const x = d?.extraction;
  const spoken: Lang = lang || d?.call.language || "hi";
  const script = scripts.data?.scripts[scriptId || a?.script_id || "general"];
  const read = (text: string) => void speak(text, spoken).then((r) => setMessage(r.message));

  const pins = useMemo<Pin[]>(() => {
    const r = resources.data;
    if (!r) return [];
    const out: Pin[] = [
      ...r.facilities.map((f) => ({ ...f, label: f.name, kind: "facility" as const })),
      ...r.ashas.map((f) => ({ ...f, label: f.name, kind: "asha" as const })),
      ...r.ambulances.map((f) => ({ ...f, label: f.name, kind: "ambulance" as const })),
    ];
    if (d?.lat && d.lng) out.push({ id: d.id, lat: d.lat, lng: d.lng, label: `${d.id} ${d.village || ""}`, kind: "incident", level: d.level });
    return out;
  }, [resources.data, d?.id, d?.lat, d?.lng, d?.level, d?.village]);
  const centre = d?.lat && d.lng ? { lat: d.lat, lng: d.lng } : resources.data?.center || { lat: 20.205, lng: 85.64 };

  if (session.ready && session.user && query && !id)
    return (
      <Shell session={session} permission="incident.assign" title="Call">
        <div className="card">
          <Empty icon={Phone}>No call is open.</Empty>
          <div className="flex justify-center pb-8">
            <Link href="/dispatch/" className="btn btn-primary">
              See all calls
            </Link>
          </div>
        </div>
      </Shell>
    );

  const sent = !!d?.assigned && !!(d.assigned.ambulance || d.assigned.asha || d.assigned.facility);
  // On a phone one tab shows at a time. On a wide screen "now" sits beside the other two.
  const pane = (t: Tab) => `${tab === t ? "flex" : "hidden"} min-w-0 flex-col gap-4 lg:flex`;
  const helpers = (names: [icon: ReactNode, text: string | undefined][]) => (
    <ul className="flex flex-col gap-2.5">
      {names.map(
        ([icon, text], n) =>
          text && (
            <li key={n} className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl tile">{icon}</span>
              <span className="font-bold">{text}</span>
            </li>
          ),
      )}
    </ul>
  );
  const best = rec.data?.ready ? rec.data : null;
  const bestAmb = best?.ambulances.find((m) => m.id === best.recommended.ambulance_id);
  const bestFac = best?.facilities.find((f) => f.id === best.recommended.facility_id);
  const bestAsha = best?.ashas.find((w) => w.id === best.recommended.asha_id);

  return (
    <Shell
      session={session}
      permission="incident.assign"
      bare
      title={d?.id || "Call"}
      note={d ? `Status: ${words(d.status)}` : undefined}
      left={
        <Link href="/dispatch/" className="btn btn-icon knob" aria-label="Back to all calls">
          <ArrowLeft {...ICON} />
        </Link>
      }
      right={
        d && (
          <button type="button" className="btn btn-icon knob" aria-label="More actions" onClick={() => setMode("more")}>
            <Ellipsis {...ICON} />
          </button>
        )
      }
    >
      {!d ? (
        <div className="card">{inc.error ? <ErrorLine>{inc.error}</ErrorLine> : <Empty>Opening the call</Empty>}</div>
      ) : (
        <>
          <div role="tablist" aria-label="Call" className="mb-4 flex dock p-1 lg:hidden">
            {TABS.map(([t, name]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`min-h-[44px] flex-1 rounded-full px-2 text-meta font-bold transition ${tab === t ? "tile" : "text-muted"}`}
              >
                {name}
              </button>
            ))}
          </div>
          <ErrorLine>{action.error || inc.error}</ErrorLine>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className={pane("now")}>
              <section className={`rounded-card p-5 ${look(d.level).soft}`} aria-live="polite">
                <div className="flex items-start gap-4">
                  <LevelIcon level={d.level} className="h-14 w-14" />
                  <div className="min-w-0">
                    <LevelTag level={d.level} />
                    <h2 className="mt-1 text-title leading-tight">{sentence(a?.label) || "Listening"}</h2>
                    <p className="mt-1 flex items-center gap-1">
                      <MapPin aria-hidden size={16} className="shrink-0" /> {[d.village, d.landmark].filter(Boolean).join(", ") || "Place not known yet"}
                    </p>
                    <ExactPlace metres={d.exact_m} />
                  </div>
                </div>
                {d.action && <p className="mt-4 rounded-2xl bg-surface p-4 font-bold">{d.action}</p>}
                {!!a?.evidence.length && (
                  <div className="mt-4">
                    <p className="mb-2 text-meta font-bold">Because the caller said</p>
                    <div className="flex flex-wrap gap-2">
                      {a.evidence.map((e) => (
                        <span key={e.signal} className="rounded-full bg-surface px-3.5 py-1.5 text-meta font-bold">
                          &ldquo;{e.phrase}&rdquo;
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {d.overridden && d.override && (
                  <p className="mt-3 text-meta">
                    Changed by {d.override.by} to {d.override.level}. The system said {d.system_level || "nothing yet"}.
                  </p>
                )}
                {d.override?.superseded && <p className="mt-3 text-meta font-bold">The caller said something new and serious, so the level went up again.</p>}
              </section>

              {open && (
                <Card title="Is this level right?">
                  <div className="grid grid-cols-3 gap-2" role="group" aria-label="Set the level">
                    {Object.entries(KEYS).map(([k, level]) => (
                      <button
                        key={k}
                        type="button"
                        title={`Key ${k}`}
                        aria-pressed={d.level === level}
                        className={`btn px-2 ${d.level === level ? look(level).solid : lower === level ? "bg-text text-bg" : `${look(level).soft} ${look(level).text}`}`}
                        disabled={action.busy}
                        onClick={() => setLevel(level)}
                      >
                        {level}
                      </button>
                    ))}
                  </div>
                  {a?.human_review_required && !d.overridden && <p className="mt-3 text-meta text-muted">Please check this one. Press the right level to confirm or change it.</p>}
                </Card>
              )}

              <Card title={sent ? "Help on the way" : "Best help nearby"}>
                {sent
                  ? helpers([
                      [<Ambulance key="a" {...ICON} />, d.assigned?.ambulance?.name],
                      [<Building2 key="b" {...ICON} />, d.assigned?.facility?.name],
                      [<HeartHandshake key="c" {...ICON} />, d.assigned?.asha?.name],
                    ])
                  : best
                    ? helpers([
                        [<Ambulance key="a" {...ICON} />, bestAmb && `${bestAmb.name}, about ${bestAmb.eta_min} min`],
                        [<Building2 key="b" {...ICON} />, bestFac && `${bestFac.name}, ${bestFac.distance_km} km`],
                        [<HeartHandshake key="c" {...ICON} />, bestAsha && `${bestAsha.name}${bestAsha.covers ? ", covers this village" : `, ${bestAsha.distance_km} km`}`],
                      ])
                    : <p className="text-muted">{rec.data?.reason || rec.error || "Looking for help nearby"}</p>}
              </Card>

              <Card
                title="Read to the caller"
                right={
                  <button type="button" className="btn btn-soft btn-sm" disabled={!script} onClick={() => script && read(script[spoken])}>
                    <Volume2 {...ICON} /> Listen
                  </button>
                }
              >
                <p className="text-lg">{script?.[spoken]}</p>
                {spoken !== "en" && <p className="mt-2 text-meta text-muted">{script?.en}</p>}
                <div className="mt-4 flex gap-2">
                  <select className="input min-w-0 flex-1" aria-label="Choose a script" value={scriptId || a?.script_id || "general"} onChange={(e) => setScriptId(e.target.value)}>
                    {Object.entries(scripts.data?.scripts || {}).map(([k, s]) => (
                      <option key={k} value={k}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                  <select className="input w-32" aria-label="Script language" value={spoken} onChange={(e) => setLang(e.target.value as Lang)}>
                    {(Object.keys(LANG_NAME) as Lang[]).map((l) => (
                      <option key={l} value={l}>
                        {LANG_NAME[l]}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-2 text-label text-muted">This text is waiting for a doctor&apos;s review.</p>
              </Card>
            </div>

            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
              <div className={pane("talk")}>
                <Card title={d.call.status === "active" ? "Call in progress" : "Conversation"}>
                  <div className="flex flex-col gap-2">
                    {d.transcript.map((l) => (
                      <div key={l.seq} className="line-in flex items-end gap-1">
                        <div className={`min-w-0 max-w-[80%] rounded-card rounded-bl-md px-4 py-2.5 ${l.flagged ? "bg-amber-soft" : "bg-raised"}`}>
                          {lineText(l)}
                          <span className="block text-label text-muted">
                            {l.stamp}
                            {isAnswer(l) && ", pressed a button"}
                            {l.low_confidence && ", not sure we heard this correctly"}
                            {l.flagged && ", marked as wrong"}
                          </span>
                        </div>
                        <button type="button" className="flex h-10 w-9 items-center justify-center rounded-full text-muted" aria-label={`Read line ${l.seq + 1} aloud`} onClick={() => read(lineText(l))}>
                          <Volume2 {...ICON} size={18} />
                        </button>
                        <button
                          type="button"
                          className={`flex h-10 w-9 items-center justify-center rounded-full ${l.flagged ? "text-amber-ink" : "text-muted"}`}
                          aria-pressed={l.flagged}
                          aria-label={`Mark line ${l.seq + 1} as wrong`}
                          onClick={() => void act(() => api(`/calls/${d.call_id}/utterance/${l.seq}/flag`, { flagged: !l.flagged }))}
                        >
                          <Flag {...ICON} size={18} />
                        </button>
                      </div>
                    ))}
                    {!d.transcript.length && <Empty>Nothing has been said yet.</Empty>}
                  </div>
                  {d.call.status === "active" && (
                    <div className="mt-4 rounded-2xl bg-accent-soft p-4">
                      <p className="mb-3 font-bold">Is the person awake?</p>
                      <div className="flex gap-2">
                        {(["1", "2"] as const).map((k) => (
                          <button key={k} type="button" className="btn flex-1 bg-surface" onClick={() => void act(() => api(`/calls/${d.call_id}/utterance`, { dtmf: k }))}>
                            {k === "1" ? "Yes" : "No"}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
                {!!d.repairs.length && (
                  <Card title="Ask the caller">
                    {[...d.repairs].reverse().map((q) => (
                      <div key={q.key} className="flex items-center gap-3 border-b border-border py-3 last:border-b-0">
                        <div className="min-w-0 flex-1">
                          <p className="font-bold">{q.text[spoken]}</p>
                          {spoken !== "en" && <p className="text-meta text-muted">{q.text.en}</p>}
                        </div>
                        <button type="button" className="btn btn-soft btn-icon" onClick={() => read(q.text[spoken])} aria-label={`Read: ${q.text.en}`}>
                          <Volume2 {...ICON} />
                        </button>
                      </div>
                    ))}
                  </Card>
                )}
              </div>

              <div className={pane("details")}>
                <div className="card h-[230px] overflow-hidden">
                  <MapView pins={pins} center={centre} />
                </div>
                <Card title="What we know">
                  <Facts
                    rows={[
                      ["Emergency", sentence(x?.emergency_type)],
                      ["Danger signs", x?.red_flags.map(words).join(", ") || "None heard"],
                      ["Pregnancy", sentence(x?.pregnancy_status)],
                      ["Since when", x?.time_since_onset],
                      ["Age group", sentence(x?.age_group)],
                      ["People hurt", x?.victim_count],
                      ["Language", x?.language.mix.map((m) => `${m.name} ${Math.round(m.share * 100)}%`).join(", ")],
                    ]}
                  />
                </Card>
                <Card title="Notes">
                  {d.notes.map((n, i) => (
                    <div key={i} className="mb-2 rounded-2xl bg-raised px-4 py-2.5">
                      <p>{n.text}</p>
                      <p className="text-label text-muted">
                        {n.author}, {clock(n.ts).slice(0, 5)}
                        {n.kind === "voice" && ", voice note"}
                      </p>
                    </div>
                  ))}
                  <form
                    className="flex items-end gap-2"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (note.trim()) void act(() => api(`/incidents/${d.id}/note`, { text: note }), "Note saved").then((ok) => ok && setNote(""));
                    }}
                  >
                    <textarea
                      ref={noteBox}
                      rows={1}
                      maxLength={2000}
                      className="input"
                      aria-label="Add a note"
                      placeholder="Add a note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.form?.requestSubmit();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <button className="btn btn-primary btn-icon h-12 w-12" aria-label="Save note" disabled={!note.trim() || action.busy}>
                      <Send {...ICON} />
                    </button>
                  </form>
                </Card>
                <Fold title="How this was decided">
                  <p className="mb-3">{a?.explanation || "Listening."}</p>
                  <Facts
                    rows={[
                      ["Rules used", a?.rule_ids.join(", ") || "None"],
                      ["Signs heard", a?.signals.map(words).join(", ") || "None"],
                      ["Said but denied", a?.negated.map(words).join(", ") || "None"],
                      ["Model score for RED", a?.model_score != null ? `${a.model_score.toFixed(2)} (${a.model_version})` : "Not available"],
                      ["Rules version", a?.rules_version],
                    ]}
                  />
                  <p className="mt-3 text-label text-muted">Written rules decide. The model can only raise AMBER to RED, at 0.80 or more, for a person to check.</p>
                </Fold>
                <Fold title="Timeline">
                  <ol className="flex flex-col gap-3">
                    {[...d.timeline].reverse().map((e, i) => (
                      <li key={d.timeline.length - i} className="border-l-4 border-accent-soft pl-3 text-meta">
                        <span className="text-muted">
                          {clock(e.ts)}, {e.actor}
                        </span>
                        <span className="block">{e.detail}</span>
                      </li>
                    ))}
                  </ol>
                </Fold>
                {d.closure && (
                  <p className="px-2 text-meta text-muted">
                    Closed as {words(d.closure.outcome)} by {d.closure.by}.
                  </p>
                )}
              </div>
            </div>
          </div>

          {open && (
            <div className="no-print dock-strip lg:left-56">
              <div className="dock mx-auto flex max-w-[560px] gap-2 p-2">
                <button type="button" className={`btn min-h-[56px] flex-1 text-lg ${sent ? "btn-soft" : "btn-primary"}`} onClick={startAssign} disabled={!rec.data?.ready}>
                  <Ambulance {...ICON} size={24} /> {sent ? "Change" : "Send help"}
                </button>
                {sent && (
                  <button type="button" className="btn btn-primary min-h-[56px] flex-1 text-lg" onClick={() => setMode("close")}>
                    Close call
                  </button>
                )}
              </div>
            </div>
          )}

          <Sheet open={mode === "assign"} onClose={() => setMode(null)} title="Send help">
            {rec.data && (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  confirmAssign();
                }}
              >
                <p className="text-muted">We picked the best match. Change it if you need to.</p>
                <Pick
                  label="Ambulance"
                  value={picks.ambulance_id}
                  onChange={(v) => setPicks((p) => ({ ...p, ambulance_id: v }))}
                  options={rec.data.ambulances.map((m) => [m.id, `${m.name}, ${m.available ? `${m.eta_min} min` : "busy"}`, !m.available])}
                />
                <Pick
                  label="Hospital"
                  value={picks.facility_id}
                  onChange={(v) => setPicks((p) => ({ ...p, facility_id: v }))}
                  options={rec.data.facilities.map((f) => [f.id, `${f.name}, ${f.distance_km} km${f.suitable ? "" : `, no ${f.missing?.join(", ")}`}`, false])}
                />
                <Pick
                  label="ASHA worker"
                  value={picks.asha_id}
                  onChange={(v) => setPicks((p) => ({ ...p, asha_id: v }))}
                  options={rec.data.ashas.map((w) => [w.id, `${w.name}, ${w.distance_km} km${w.covers ? ", covers this village" : ""}`, false])}
                />
                <ErrorLine>{action.error}</ErrorLine>
                <button data-focus className="btn btn-primary min-h-[56px] text-lg" disabled={action.busy}>
                  Confirm and send
                </button>
              </form>
            )}
          </Sheet>

          <Sheet open={mode === "close"} onClose={() => setMode(null)} title="How did it end?">
            <div className="flex flex-col gap-2" role="radiogroup" aria-label="Outcome">
              {OUTCOMES.map(([v, t]) => (
                <button key={v} type="button" role="radio" aria-checked={outcome === v} onClick={() => setOutcome(v)} className={`btn ${outcome === v ? "bg-accent-soft text-accent" : ""}`}>
                  {t}
                </button>
              ))}
            </div>
            <ErrorLine>{action.error}</ErrorLine>
            <button
              type="button"
              data-focus
              className="btn btn-primary mt-4 min-h-[56px] w-full text-lg"
              disabled={action.busy}
              onClick={() => void act(() => api(`/incidents/${d.id}/close`, { outcome }), "Call closed").then((ok) => ok && setMode(null))}
            >
              Close call
            </button>
          </Sheet>

          <Sheet open={mode === "more"} onClose={() => setMode(null)} title="More">
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="btn justify-start"
                disabled={!open}
                onClick={() => {
                  setPlace({ village: d.village || "", landmark: d.landmark || "" });
                  setMode("edit");
                }}
              >
                <MapPin {...ICON} /> Change the place
              </button>
              <Link className="btn justify-start" href={`/report/?id=${d.id}`}>
                <FileText {...ICON} /> Open the report
              </Link>
              <button
                type="button"
                className="btn justify-start"
                disabled={!open}
                onClick={() => {
                  setOutcome("false_positive");
                  setMode("close");
                }}
              >
                <ThumbsDown {...ICON} /> False alarm
              </button>
              <button type="button" className="btn btn-danger justify-start" disabled={!open} onClick={() => setMode("close")}>
                <PhoneOff {...ICON} /> Close this call
              </button>
            </div>
          </Sheet>

          <Sheet open={mode === "edit"} onClose={() => setMode(null)} title="Change the place">
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api(`/incidents/${d.id}/edit`, place), "Place saved").then((ok) => ok && setMode(null));
              }}
            >
              <input className="input" list="villages" aria-label="Village" placeholder="Village" value={place.village} onChange={(e) => setPlace({ ...place, village: e.target.value })} />
              <datalist id="villages">{resources.data?.villages.map((v) => <option key={v.name} value={v.name} />)}</datalist>
              <input className="input" aria-label="Landmark" placeholder="Landmark, such as a temple or school" value={place.landmark} onChange={(e) => setPlace({ ...place, landmark: e.target.value })} />
              <p className="text-meta text-muted">Or press the spot on the map.</p>
              <div className="h-[200px] overflow-hidden rounded-card">
                <MapView
                  pins={pins}
                  center={centre}
                  onPick={(lat, lng) => void act(() => api(`/incidents/${d.id}/edit`, { lat, lng }), "Place saved").then((ok) => ok && setMode(null))}
                />
              </div>
              <ErrorLine>{action.error}</ErrorLine>
              <button className="btn btn-primary" disabled={action.busy}>
                Save place
              </button>
            </form>
          </Sheet>
          <Toast>{message}</Toast>
        </>
      )}
    </Shell>
  );
}

function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value?: string | null;
  options: [id: string, text: string, disabled: boolean][];
  onChange: (v: string | null) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-meta font-bold">{label}</span>
      <select className="input" value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">None</option>
        {options.map(([id, text, disabled]) => (
          <option key={id} value={id} disabled={disabled}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
