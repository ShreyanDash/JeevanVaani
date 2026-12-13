"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Keyboard, Mic, MicOff, Phone, PhoneCall, PhoneOff, Play, Send, Volume2 } from "lucide-react";
import { AskCard } from "@/components/AskCard";
import { CprBeat } from "@/components/CprBeat";
import { LangPicker } from "@/components/LangPicker";
import { HelpCard } from "@/components/HelpCard";
import { FamilyAlert, FamilyRow } from "@/components/Family";
import { Shell } from "@/components/Shell";
import { Steps } from "@/components/Steps";
import { Card, Empty, ErrorLine, ICON, LevelIcon, LevelTag, Sheet, look } from "@/components/ui";
import { lineText } from "@/lib/answers";
import { api, isNative } from "@/lib/api";
import { useAction, useApi, useLive, useSession, useSettled } from "@/lib/hooks";
import { useLang } from "@/lib/prefs";
import { speak, stopSpeaking, useSpeech } from "@/lib/speech";
import type { CallState, DemoScript, Level, Scripts, Text3 } from "@/lib/types";

const SAMPLE: Record<string, { title: string; level: Level }> = {
  red_pph: { title: "Bleeding after a birth", level: "RED" },
  green_cut: { title: "A small cut", level: "GREEN" },
  correction_maternal: { title: "Pregnant, with a headache", level: "AMBER" },
};
const SAYS: Record<Level, string> = {
  RED: "This is urgent. Call 112 now if this is real.",
  AMBER: "We are checking this carefully.",
  GREEN: "This does not sound urgent.",
};

export default function Call() {
  const session = useSession();
  const [lang, setLang] = useLang();
  const [asking, setAsking] = useState(false);
  const [callId, setCallId] = useState<string | null>(null);
  const [state, setState] = useState<CallState | null>(null);
  const latest = useApi<CallState | null>(session.user?.permissions.includes("call.start") ? "/calls/latest" : null);
  const [notice, setNotice] = useState<Text3 | null>(null);
  const [voice, setVoice] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [typing, setTyping] = useState(false);
  const scripts = useApi<Scripts>("/scripts");
  const demo = useApi<{ note: string; scripts: DemoScript[] }>("/demo/scripts");
  const action = useAction();
  const top = useRef<HTMLDivElement>(null);
  const started = useRef(0);

  const refresh = useCallback(async () => {
    if (!callId) return;
    const next = await api<CallState>(`/calls/${callId}/state`).catch(() => null); // the next update tries again
    if (next) setState(next);
  }, [callId]);

  // Lines go out one at a time so they cannot arrive in the wrong order, and none is dropped while another action runs.
  const [sendError, setSendError] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback(
    (text: string, confidence: number, source: "speech" | "typed") => {
      const id = callId;
      if (!id) return;
      const endMs = Date.now() - started.current;
      const took = Math.min(endMs, Math.round((text.split(/\s+/).length / 2.5) * 1000));
      queue.current = queue.current
        .then(() => api<CallState>(`/calls/${id}/utterance`, { text, confidence, source, start_ms: endMs - took, end_ms: endMs }))
        .then((next) => {
          setState(next);
          setSendError(null);
        })
        .catch((e: Error) => setSendError(`"${text}" was not sent: ${e.message}.`));
    },
    [callId],
  );
  // Answers wait in the same line as words, so the next question always follows from everything sent so far.
  const [answering, setAnswering] = useState(false);
  const answerQuestion = (question: string, answer: "yes" | "no" | "unsure") => {
    const id = callId;
    stopSpeaking();
    setAnswering(true);
    queue.current = queue.current
      .then(() => api<CallState>(`/calls/${id}/answer`, { question, answer }))
      .then((next) => {
        setState(next);
        setSendError(null);
      })
      .catch((e: Error) => setSendError(`Your answer was not sent: ${e.message}.`))
      .finally(() => setAnswering(false));
  };
  const speech = useSpeech(useCallback((t: string, c: number) => send(t, c, "speech"), [send]));
  useLive(() => void Promise.all([refresh(), latest.reload()]));

  const lines = state?.transcript.length || 0;
  useEffect(() => {
    if (lines) top.current?.scrollIntoView({ block: "start" }); // keeps "Do this now" on the screen
  }, [lines]);

  const active = state?.call.status === "active";
  const stopMic = speech.stop;
  useEffect(() => {
    if (state && !active) stopMic();
  }, [state, active, stopMic]);

  const begin = async (consent: boolean) => {
    setNotice(null);
    setVoice(null);
    setState(null);
    const { id } = await api<{ id: string }>("/calls/start", { language: lang, channel: isNative() ? "android" : "browser" });
    const out = await api<{ notice: Text3 | null }>(`/calls/${id}/consent`, { agreed: consent });
    if (!consent) {
      setNotice(out.notice);
      setAsking(false);
      setCallId(null);
      return null;
    }
    started.current = Date.now();
    setCallId(id);
    setState(await api<CallState>(`/calls/${id}/state`));
    setAsking(false);
    return id;
  };

  const play = (script: DemoScript) =>
    void action.run(async () => {
      const id = await begin(true);
      if (id) await api(`/calls/${id}/replay`, { script_id: script.id });
    });

  const answer = (yes: boolean) =>
    void action.run(async () => {
      if ((await begin(yes)) && speech.supported) await speech.start(lang);
    });

  // Hands-free: the advice is read when the caller stops talking, and after a question nobody has a free hand to answer.
  const silent = useSettled(`${lines} ${speech.partial}`, 5000);
  const unanswered = useSettled(state?.question?.id || "", 12_000);

  const reset = () => {
    setCallId(null);
    setState(null);
  };

  const hangUp = () =>
    void action.run(async () => {
      speech.stop();
      await queue.current;
      await api(`/calls/${callId}/end`, {});
      await refresh();
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim()) send(typed.trim(), 0.95, "typed");
    setTyped("");
    (document.activeElement as HTMLElement | null)?.blur(); // closes the keyboard, so the advice is not behind it
  };

  const prompt = scripts.data?.prompts.consent;
  const read = (text: string) => void speak(text, lang).then((r) => setVoice(r.ok ? null : r.message));

  const level = state?.incident?.level;
  const error = sendError || (state && !active ? null : speech.error) || action.error || scripts.error;

  if (!state)
    return (
      <Shell session={session} permission="call.start" title="Get help">
        <div className="mx-auto max-w-[560px]">
          {latest.data && (
            <div className="mb-4">
              <HelpCard state={latest.data} onChange={() => void latest.reload()} />
            </div>
          )}
          <div className="card p-[18px]">
            <div className="flex items-center gap-[18px]">
              <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border border-border-strong text-accent">
                <Phone aria-hidden size={38} strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-lg">Speak to get help</h2>
                <p className="text-meta font-medium text-muted">You can mix Odia, Hindi and English.</p>
              </div>
            </div>
            <div className="mt-4">
              <LangPicker value={lang} onChange={setLang} />
            </div>
            <button type="button" onClick={() => setAsking(true)} className="btn btn-primary mt-3 w-full">
              <Mic {...ICON} /> Start the call
            </button>
          </div>
          <a href="tel:112" className="tint-red mt-3 block rounded-card p-[18px] transition active:scale-[.98]">
            <span className="flex items-center gap-2 text-lg font-extrabold text-red-ink">
              <PhoneCall {...ICON} /> Real emergency? Call 112
            </span>
            <span className="mt-0.5 block text-meta font-medium text-muted">Use this if you or someone nearby needs help now. This demo does not send a real ambulance.</span>
          </a>
          {session.user?.role === "caller" && (
            <div className="mt-3">
              <FamilyRow name={session.user.name} lang={lang} />
            </div>
          )}
          {notice && (
            <div className="mt-4 rounded-card bg-amber-soft p-5 text-amber-ink" role="status">
              <p className="font-bold">{notice[lang]}</p>
              {lang !== "en" && <p className="mt-1 text-meta">{notice.en}</p>}
            </div>
          )}
          <ErrorLine>{!asking && error}</ErrorLine>
          <h2 className="mb-2 mt-7 text-lg">Try a sample call</h2>
          <div className="flex flex-col gap-3">
            {demo.data?.scripts.map((s) => {
              const sample = SAMPLE[s.id] || { title: s.title, level: "AMBER" as const };
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={action.busy}
                  onClick={() => play(s)}
                  aria-label={`Play: ${sample.title}`}
                  className="card flex items-center gap-4 p-4 text-left transition active:scale-[.98] disabled:opacity-50"
                >
                  <LevelIcon level={sample.level} />
                  <span className="flex-1 font-extrabold">{sample.title}</span>
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl tile">
                    <Play {...ICON} size={18} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <Sheet open={asking} onClose={() => setAsking(false)} title="Before we start">
          {prompt && (
            <div className="rounded-card bg-accent-soft p-5">
              <p className="text-lg font-bold">{prompt[lang]}</p>
              {lang !== "en" && <p className="mt-2 text-meta text-muted">{prompt.en}</p>}
              <button type="button" className="btn btn-sm mt-4 bg-surface text-accent" onClick={() => read(prompt[lang])}>
                <Volume2 {...ICON} /> Listen
              </button>
            </div>
          )}
          {voice && <p className="mt-2 text-meta text-muted">{voice}</p>}
          <ErrorLine>{error}</ErrorLine>
          <div className="mt-5 flex flex-col gap-2">
            <button type="button" data-focus className="btn btn-primary text-lg" disabled={action.busy || !prompt} onClick={() => answer(true)}>
              Yes, I agree
            </button>
            <button type="button" className="btn" disabled={action.busy} onClick={() => answer(false)}>
              No
            </button>
          </div>
        </Sheet>
      </Shell>
    );

  return (
    <Shell session={session} permission="call.start" bare={active} title={active ? "On the call" : "Call ended"}>
      <div className="mx-auto max-w-[640px]">
        <div ref={top} className={`flex scroll-mt-12 items-center gap-4 rounded-card p-4 ${look(level).soft}`} aria-live="polite">
          <LevelIcon level={level} />
          <div className="min-w-0">
            <LevelTag level={level} />
            <p className={`mt-1 font-extrabold ${look(level).text}`}>{!active ? "The call has ended." : level ? SAYS[level] : lines ? "We are reading your message. Tell us more." : "Tell us what happened."}</p>
          </div>
        </div>

        {session.user?.role === "caller" && <FamilyAlert key={state.call.id} state={state} name={session.user.name} lang={lang} />}
        {active && state.question && (
          <AskCard
            question={state.question}
            lang={lang}
            quiet={speech.active}
            busy={answering}
            onAnswer={(a) => state.question && answerQuestion(state.question.id, a)}
            onRead={(text, asked) => void speak(text, lang).then((r) => asked && setVoice(r.ok ? null : r.message))}
          />
        )}
        {state.script && (
          <Card
            className="mt-3"
            title="Do this now"
          >
            {state.script.title !== scripts.data?.scripts.general?.title && <p className="font-bold text-accent">{state.script.title}</p>}
            <div className="mt-2">
              <Steps
                text={state.script[lang]}
                lang={lang}
                mic={speech.active}
                silent={silent}
                hold={!active || state.call.replaying || (!!state.question && !unanswered)}
                onMic={(on) => (on ? active && void speech.start(lang) : speech.stop())}
              />
            </div>
            {lang !== "en" && <p className="mt-2 text-meta text-muted">{state.script.en}</p>}
            {state.script.title === scripts.data?.scripts.not_breathing?.title && <CprBeat />}
            <p className="mt-2 text-label text-muted">This text is waiting for a doctor&apos;s review.</p>
          </Card>
        )}
        {voice && <p className="mt-2 text-meta text-muted">{voice}</p>}
        <ErrorLine>{error}</ErrorLine>
        <a href="tel:112" className="btn btn-danger mt-3 w-full">
          <PhoneCall {...ICON} /> Real emergency? Call 112
        </a>

        <div className="mt-4">
          <HelpCard state={state} onChange={setState} />
        </div>
        <div className="my-4 flex flex-col items-end gap-2">
          {state.transcript.map((l) => (
            <div key={l.seq} className="line-in max-w-[88%] rounded-card rounded-br-md bg-accent px-4 py-2.5 text-on-accent">
              {lineText(l, lang)}
              {l.low_confidence && <span className="block text-label">Not sure we heard this correctly</span>}
            </div>
          ))}
          {speech.partial && <div className="max-w-[88%] rounded-card rounded-br-md bg-accent-soft px-4 py-2.5 text-accent">{speech.partial}</div>}
          {!lines && !speech.partial && (
            <div className="w-full">
              <Empty icon={Mic}>{speech.active ? "We are listening. Say what happened and where you are." : "Your words will show here."}</Empty>
            </div>
          )}
        </div>

        {!active && (
          <div className="mt-4 flex flex-col gap-2">
            {state.incident && session.user?.permissions.includes("incident.assign") && (
              <Link href={`/console/?id=${state.incident.id}`} className="btn btn-primary">
                Open this call and send help
              </Link>
            )}
            <button type="button" className="btn" onClick={reset}>
              Done
            </button>
          </div>
        )}
      </div>

      {active && (
        <div className="dock-strip lg:left-56">
          <div className="dock mx-auto max-w-[640px] p-4">
            {state.call.replaying ? (
              <p className="py-2 text-center font-bold text-muted">Playing a sample call</p>
            ) : (
              <>
                {typing && (
                  <form onSubmit={submit} className="mb-3 flex gap-2">
                    <input
                      className="input"
                      autoFocus
                      aria-label="Type what happened"
                      placeholder="Type what happened"
                      value={typed}
                      maxLength={1000}
                      onChange={(e) => setTyped(e.target.value)}
                    />
                    <button className="btn btn-primary btn-icon h-[52px] w-[52px]" aria-label="Send">
                      <Send {...ICON} />
                    </button>
                  </form>
                )}
                <div className="flex items-center justify-around">
                  <button type="button" aria-pressed={typing} onClick={() => setTyping(!typing)} className="btn btn-icon h-14 w-14" aria-label="Type instead">
                    <Keyboard {...ICON} size={24} />
                  </button>
                  <button
                    type="button"
                    disabled={speech.supported === false}
                    onClick={() => (speech.active ? speech.stop() : (stopSpeaking(), void speech.start(lang)))}
                    aria-label={speech.active ? "Stop the microphone" : "Start the microphone"}
                    className={`relative isolate flex h-20 w-20 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-40 ${speech.active ? "listening bg-accent text-on-accent" : "tile"}`}
                  >
                    {speech.active ? <Mic aria-hidden size={34} /> : <MicOff aria-hidden size={34} />}
                  </button>
                  <button type="button" onClick={hangUp} className="btn btn-icon h-14 w-14 bg-red text-white" aria-label="End the call">
                    <PhoneOff {...ICON} size={24} />
                  </button>
                </div>
                <p className="mt-2 text-center text-label text-muted">
                  {speech.supported === false ? "No speech recognition on this device. Type instead." : speech.active ? speech.partial.slice(-60) || "Listening" : "Microphone is off"}
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}
