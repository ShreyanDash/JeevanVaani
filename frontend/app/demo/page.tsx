"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { Ambulance, ChevronRight, Keyboard, Mic, MicOff, Phone, PhoneOff, Play, Send, Volume2 } from "lucide-react";
import { AskCard } from "@/components/AskCard";
import { SunBeat } from "@/components/CprBeat";
import { FamilyAlert, FamilyRow } from "@/components/Family";
import { HelpView, SharePlace, useHelp } from "@/components/HelpCard";
import { Landscape, groundOf, skyOf } from "@/components/Landscape";
import { LangPicker } from "@/components/LangPicker";
import { RoleMenu, Shell } from "@/components/Shell";
import { Steps } from "@/components/Steps";
import { ErrorLine, ICON, LevelTag, Sheet } from "@/components/ui";
import { isAnswer, lineText } from "@/lib/answers";
import { api, isNative } from "@/lib/api";
import { useAction, useApi, useLive, useSession, useSettled } from "@/lib/hooks";
import { OWN_NAME, useLang } from "@/lib/prefs";
import { LANG_NAME, speak, stopSpeaking, useSpeech } from "@/lib/speech";
import type { CallState, DemoScript, Lang, Level, Scripts, Text3 } from "@/lib/types";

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
const ASKS: Record<Lang, string> = { or: "କ'ଣ ହେଲା?", hi: "क्या हुआ?", en: "What happened?" };
const DONE = "jv.call.seen"; // the call whose night screen was left, for this visit only

export default function Call() {
  const session = useSession();
  const [lang, setLang] = useLang();
  const [asking, setAsking] = useState<null | "speak" | "type">(null);
  const [picking, setPicking] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  const [night, setNight] = useState(false); // the person asked to see their last call
  useEffect(() => setSeen(window.sessionStorage.getItem(DONE)), []);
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
    if (lines) window.scrollTo({ top: 0 }); // keeps the question and the advice on the screen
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
      setAsking(null);
      setCallId(null);
      return null;
    }
    started.current = Date.now();
    setCallId(id);
    setState(await api<CallState>(`/calls/${id}/state`));
    setAsking(null);
    return id;
  };

  const play = (script: DemoScript) =>
    void action.run(async () => {
      const id = await begin(true);
      if (id) await api(`/calls/${id}/replay`, { script_id: script.id });
    });

  const answer = (yes: boolean) =>
    void action.run(async () => {
      const type = asking === "type";
      if (!(await begin(yes))) return;
      setTyping(type || speech.supported === false);
      if (!type && speech.supported) await speech.start(lang);
    });

  // Hands-free: the advice is read when the caller stops talking, and after a question nobody has a free hand to answer.
  const silent = useSettled(`${lines} ${speech.partial}`, 5000);
  const unanswered = useSettled(state?.question?.id || "", 12_000);

  const reset = () => {
    setCallId(null);
    setState(null);
    setTyping(false);
    setNight(!!state?.incident);
    void latest.reload();
  };
  const leave = (id: string | null) => {
    if (id) window.sessionStorage.setItem(DONE, id);
    else window.sessionStorage.removeItem(DONE);
    setSeen(id);
    setNight(!id);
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
    if (speech.supported) setTyping(false); // makes room for the advice
    (document.activeElement as HTMLElement | null)?.blur(); // closes the keyboard, so the advice is not behind it
  };

  const prompt = scripts.data?.prompts.consent;
  const read = (text: string) => void speak(text, lang).then((r) => setVoice(r.ok ? null : r.message));

  const level = state?.incident?.level;
  const error = sendError || (state && !active ? null : speech.error) || action.error || scripts.error;

  const { user } = session;
  const past = latest.data?.incident ? latest.data : null;
  const coming = useHelp(past);
  const now = useHelp(state);
  const menu = (dark: boolean) => user && <RoleMenu user={user} className={dark ? "on-land" : "bg-white/70"} />;

  // The microphone always comes first, unless help is really on its way.
  if (!state && past && (night || (coming.minutes !== null && seen !== past.call.id)))
    return (
      <Shell session={session} permission="call.start" title="Your call" land={groundOf("night")}>
        <HelpView state={past} menu={menu(true)} onChange={() => void latest.reload()} onAgain={() => leave(past.call.id)} />
      </Shell>
    );

  if (!state)
    return (
      <Shell session={session} permission="call.start" title="Get help" land={groundOf("morning")}>
        <Landscape
          sky="morning"
          village
          height={176}
          above={
            <div className="px-6 pt-4">
              <div className="flex min-h-[48px] items-center justify-between gap-2">
                <p className="truncate text-lg font-medium">Hello, {user?.name}</p>
                <span className="flex gap-2">
                  <button type="button" className="btn btn-sm min-h-[48px] bg-white/70" aria-label={`Language: ${LANG_NAME[lang]}`} onClick={() => setPicking(true)}>
                    {OWN_NAME[lang]}
                  </button>
                  {menu(false)}
                </span>
              </div>
              <p className="mt-3 text-[46px] font-bold leading-[1.15] tracking-tight">{ASKS[lang]}</p>
              {lang !== "en" && <p className="text-title">{ASKS.en}</p>}
              <div className="h-[clamp(0px,11dvh-70px,64px)]" />
            </div>
          }
        >
          <div className="-mt-[112px] px-5 pb-32 text-white">
            <div className="flex flex-col items-center">
              <span className="rounded-full bg-white/15 p-4">
                <span className="block rounded-full bg-white/25 p-3">
                  <button type="button" aria-label="Tap and speak" onClick={() => setAsking("speak")} className="flex h-[116px] w-[116px] items-center justify-center rounded-full bg-white text-text transition active:scale-95">
                    <Mic aria-hidden size={48} strokeWidth={1.6} />
                  </button>
                </span>
              </span>
              <p className="mt-2 text-title font-bold">Tap and speak</p>
              <p className="text-[#E3F0EA]">Odia, Hindi, English, or all three</p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button type="button" className="btn on-land min-h-[60px] text-lg" onClick={() => setAsking("type")}>
                Type
              </button>
              <a href="tel:112" className="btn min-h-[60px] bg-white text-lg text-red-ink">
                <Phone {...ICON} /> Call 112
              </a>
            </div>
            <p className="mt-3 text-center text-meta text-[#E3F0EA]">Real emergency? Call 112. This demo does not send a real ambulance.</p>
            <ErrorLine>{!asking && error}</ErrorLine>
            {notice && (
              <div className="mt-4 rounded-card bg-amber-soft p-5 text-amber-ink" role="status">
                <p className="text-lg font-bold">{notice[lang]}</p>
                {lang !== "en" && <p className="mt-1">{notice.en}</p>}
              </div>
            )}
            <div className="mt-7 flex flex-col gap-3 text-text">
              {past && (
                <button type="button" className="card flex items-center gap-4 p-[18px] text-left" onClick={() => leave(null)}>
                  <span className="tile flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
                    <Ambulance {...ICON} size={22} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-extrabold">Your last call</span>
                    <span className="block text-meta text-muted">{coming.minutes ? `Help comes in about ${coming.minutes} min` : coming.says}</span>
                  </span>
                  <ChevronRight {...ICON} className="shrink-0 text-border-strong" />
                </button>
              )}
              {user?.role === "caller" && <FamilyRow name={user.name} lang={lang} />}
            </div>
            <h2 className="mb-2 mt-7 text-lg">Try a sample call</h2>
            <div className="overflow-hidden rounded-card bg-white/10">
              {demo.data?.scripts.map((d) => {
                const sample = SAMPLE[d.id] || { title: d.title, level: "AMBER" as const };
                return (
                  <button
                    key={d.id}
                    type="button"
                    disabled={action.busy}
                    onClick={() => play(d)}
                    aria-label={`Play: ${sample.title}`}
                    className="flex min-h-[64px] w-full items-center gap-4 border-b border-white/10 px-5 text-left font-bold transition last:border-0 active:bg-white/10 disabled:opacity-50"
                  >
                    <Play {...ICON} size={18} />
                    <span className="flex-1">{sample.title}</span>
                    <LevelTag level={sample.level} />
                  </button>
                );
              })}
            </div>
          </div>
        </Landscape>
        <Sheet open={picking} onClose={() => setPicking(false)} title="Language">
          <LangPicker
            value={lang}
            onChange={(l) => {
              setLang(l);
              setPicking(false);
            }}
          />
        </Sheet>
        <Sheet open={!!asking} onClose={() => setAsking(null)} title="Before we start">
          {prompt && (
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <p className="text-title font-bold">{prompt[lang]}</p>
                {lang !== "en" && <p className="mt-2 text-muted">{prompt.en}</p>}
              </div>
              <button type="button" className="btn btn-icon" aria-label="Listen" onClick={() => read(prompt[lang])}>
                <Volume2 {...ICON} />
              </button>
            </div>
          )}
          {voice && <p className="mt-2 text-meta text-muted">{voice}</p>}
          <ErrorLine>{error}</ErrorLine>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button type="button" className="btn min-h-[64px] text-lg" disabled={action.busy} onClick={() => answer(false)}>
              No
            </button>
            <button type="button" data-focus className="btn btn-primary min-h-[64px] text-lg" disabled={action.busy || !prompt} onClick={() => answer(true)}>
              Yes, I agree
            </button>
          </div>
        </Sheet>
      </Shell>
    );

  const sky = skyOf(level);
  const beat = !!state.script && state.script.title === scripts.data?.scripts.not_breathing?.title;
  const general = state.script?.title === scripts.data?.scripts.general?.title;
  const said = speech.partial || state.transcript.filter((l) => !isAnswer(l)).at(-1)?.text || "";
  const status = !active ? "The call has ended" : state.call.replaying ? "Sample call" : speech.active ? "Listening" : "Microphone is off";

  return (
    <Shell session={session} permission="call.start" bare={active} title={active ? "On the call" : "Call ended"} land={groundOf(sky)}>
      <Landscape
        sky={sky}
        sun={!beat}
        height={lines ? 58 : 190}
        listening={active && (speech.active || state.call.replaying)}
        heard={`${speech.partial}${lines}`}
        above={
          <div className="px-6 pt-4">
            <div className="flex min-h-[48px] items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2.5 font-medium">
                {level ? <LevelTag level={level} /> : speech.active && <span aria-hidden className="h-3 w-3 shrink-0 rounded-full bg-[#C4452B]" />}
                <span className="truncate">{status}</span>
              </span>
              <a href="tel:112" className="btn btn-sm min-h-[48px] shrink-0 bg-white text-red-ink">
                <Phone {...ICON} size={18} /> Call 112
              </a>
            </div>
            {beat ? (
              <div className="pb-1 pt-2">
                <SunBeat />
              </div>
            ) : (
              <div aria-live="polite">
                <p className={`mt-4 break-words font-medium leading-[1.16] tracking-tight ${lines ? `text-[26px] ${state.question ? "line-clamp-1" : "line-clamp-2"}` : "text-[38px]"}`}>{said || (active ? ASKS[lang] : "No words were heard.")}</p>
                <p className={`mt-1.5 text-lg leading-snug ${lines ? "pb-6" : "pb-14"}`}>{level ? SAYS[level] : lines ? "We are reading this. Tell us more." : "Say what happened and where you are."}</p>
              </div>
            )}
          </div>
        }
      >
        <div className={`flex flex-1 flex-col gap-3 px-4 text-white ${active ? "pb-44" : "pb-32"}`}>
          {user?.role === "caller" && <FamilyAlert key={state.call.id} state={state} name={user.name} lang={lang} />}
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
          {voice && <p>{voice}</p>}
          <ErrorLine>{error}</ErrorLine>
          {state.script && (
            <div className="px-2 pt-1">
              <Steps
                title={general ? "Do this now" : state.script.title}
                text={state.script[lang]}
                english={state.script.en}
                lang={lang}
                mic={speech.active}
                silent={silent}
                hold={!active || state.call.replaying || (!!state.question && !unanswered)}
                onMic={(on) => (on ? active && void speech.start(lang) : speech.stop())}
              />
              <p className="mt-3 text-label opacity-80">This text is waiting for a doctor&apos;s review.</p>
            </div>
          )}
          {!!lines && (
            <div className="mt-2 flex flex-col gap-3">
              {now.sent && (
                <p className="flex items-center gap-3 rounded-card bg-white/10 p-4 text-lg font-bold" role="status">
                  <Ambulance {...ICON} className="shrink-0" /> {now.minutes ? `Help is on the way, about ${now.minutes} min` : now.says}
                </p>
              )}
              <SharePlace state={state} onChange={setState} className="on-land" />
              <details className="rounded-card bg-white/10 px-5">
                <summary className="flex min-h-[56px] cursor-pointer items-center font-bold">What you said</summary>
                <div className="flex flex-col gap-2 pb-5">
                  {state.transcript.map((l) => (
                    <p key={l.seq}>
                      {lineText(l, lang)}
                      {l.low_confidence && <span className="block text-label opacity-80">Not sure we heard this correctly</span>}
                    </p>
                  ))}
                </div>
              </details>
            </div>
          )}
          {!active && (
            <div className="mt-2 flex flex-col gap-3">
              {state.incident && user?.permissions.includes("incident.assign") && (
                <Link href={`/console/?id=${state.incident.id}`} className="btn on-land">
                  Open this call and send help
                </Link>
              )}
              <button type="button" className="btn min-h-[60px] bg-white text-lg text-text" onClick={reset}>
                {state.incident ? "See my help" : "Done"}
              </button>
            </div>
          )}
        </div>
      </Landscape>

      {active && (
        <div className="dock-strip lg:left-56 lg:mx-auto lg:max-w-[520px]" style={{ transition: "background-color 900ms", "--ring": "rgb(255 255 255 / 0.3)" } as CSSProperties}>
          <div className="mx-auto max-w-[480px] text-white">
            {state.call.replaying ? (
              <p className="py-4 text-center font-bold">Playing a sample call</p>
            ) : (
              <>
                {typing && (
                  <form onSubmit={submit} className="day mb-3 flex gap-2">
                    <input
                      className="input !bg-white"
                      autoFocus
                      aria-label="Type what happened"
                      placeholder="Type what happened"
                      value={typed}
                      maxLength={1000}
                      onChange={(e) => setTyped(e.target.value)}
                    />
                    <button className="btn btn-icon h-[52px] w-[52px] bg-white text-text" aria-label="Send">
                      <Send {...ICON} />
                    </button>
                  </form>
                )}
                <div className="flex items-center justify-between px-4">
                  <button type="button" aria-pressed={typing} onClick={() => setTyping(!typing)} className="btn on-land btn-icon h-14 w-14" aria-label="Type instead">
                    <Keyboard {...ICON} size={24} />
                  </button>
                  <button
                    type="button"
                    disabled={speech.supported === false}
                    onClick={() => (speech.active ? speech.stop() : (stopSpeaking(), void speech.start(lang)))}
                    aria-label={speech.active ? "Stop the microphone" : "Start the microphone"}
                    className={`relative isolate flex h-[76px] w-[76px] items-center justify-center rounded-full transition active:scale-95 disabled:opacity-40 ${speech.active ? "listening bg-white text-[#12302B]" : "on-land"}`}
                  >
                    {speech.active ? <Mic aria-hidden size={32} /> : <MicOff aria-hidden size={32} />}
                  </button>
                  <button type="button" onClick={hangUp} className="btn on-land btn-icon h-14 w-14" aria-label="End the call">
                    <PhoneOff {...ICON} size={24} />
                  </button>
                </div>
                {speech.supported === false && <p className="mt-2 text-center text-label">No speech recognition on this device. Type instead.</p>}
              </>
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}
