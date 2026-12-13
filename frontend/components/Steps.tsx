"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Square, Volume2 } from "lucide-react";
import { steps } from "@/lib/steps";
import { isRecorded, speak, stopSpeaking } from "@/lib/speech";
import type { Lang } from "@/lib/types";
import { ICON } from "./ui";

const REST_MS = 2500; // time to do a step before the next one is read

/**
 * Reads the advice one step at a time, so the caller's hands stay free.
 * The microphone would hear the voice, so it rests while the steps are read and is switched on again afterwards.
 * silent: the caller has stopped talking. hold: something else goes first, such as a danger question.
 */
export function Steps({ title, text, english, lang, mic, silent, hold, onMic }: {
  title: string;
  text: string;
  english: string;
  lang: Lang;
  mic: boolean;
  silent: boolean;
  hold: boolean;
  onMic: (on: boolean) => void;
}) {
  const list = steps(text);
  const [at, setAt] = useState(0);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const turn = useRef(0); // a newer turn ends every older one
  const begun = useRef<string | null>(null); // each text starts by itself only once
  const busy = useRef(false);
  const micRests = useRef(false);

  const stop = () => {
    turn.current++;
    busy.current = false;
    stopSpeaking();
    setReading(false);
  };
  const latestMic = useRef(onMic);
  latestMic.current = onMic;
  const play = async (from: number) => {
    const mine = ++turn.current;
    begun.current = text;
    busy.current = true;
    setReading(true);
    setMessage(null);
    if (mic) {
      micRests.current = true;
      onMic(false);
      await new Promise((done) => setTimeout(done, 500)); // the phone needs a moment to switch from hearing to speaking
      if (mine !== turn.current) return;
    }
    for (let i = from; i < list.length; i++) {
      setAt(i);
      const r = await speak(list[i], lang);
      if (mine !== turn.current) return;
      if (!r.ok) {
        // No voice for this language on the device: our own recording can still read the whole text.
        const whole = isRecorded(text) && (await speak(text, lang)).ok;
        if (mine !== turn.current) return;
        if (!whole) setMessage(r.message);
        break;
      }
      await new Promise((done) => setTimeout(done, REST_MS));
      if (mine !== turn.current) return;
    }
    busy.current = false;
    setReading(false);
    if (micRests.current) latestMic.current(true);
    micRests.current = false;
  };

  useEffect(() => {
    setAt(0);
    setMessage(null);
  }, [text]);
  useEffect(
    () => () => {
      if (busy.current) begun.current = null; // interrupted, so it may start again later
      stop();
    },
    [text, hold],
  ); // new advice, a new question, the end of the call or leaving the page
  useEffect(() => {
    if (!mic) return;
    micRests.current = false; // the caller switched it on
    stop();
  }, [mic]);
  useEffect(() => {
    if (!hold && (!mic || silent) && begun.current !== text) void play(0);
  }, [text, hold, mic, silent]);

  const last = list.length - 1;
  const same = steps(english);
  return (
    <section aria-label="Do this now">
      <div className="flex items-center gap-1.5" aria-hidden>
        {list.map((_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= at ? "bg-white" : "bg-white/25"}`} />
        ))}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-4">
        <h2 className="font-medium">{title}</h2>
        <p className="shrink-0">
          Step {at + 1} of {list.length}
        </p>
      </div>
      <p key={`${text}${at}`} className="line-in mt-1 text-[26px] font-bold leading-[1.25] tracking-tight" aria-live="polite">
        {list[at]}
      </p>
      {lang !== "en" && same.length === list.length && <p className="mt-2 text-lg leading-snug opacity-90">{same[at]}</p>}
      <div className="mt-5 grid grid-cols-[52px_1fr_1fr] gap-2.5">
        <button type="button" className="btn on-land px-0" aria-label="Step before" disabled={at === 0} onClick={() => void play(at - 1)}>
          <ChevronLeft {...ICON} size={24} />
        </button>
        <button type="button" className="btn on-land" onClick={() => (reading ? stop() : void play(at))}>
          {reading ? <Square {...ICON} size={17} /> : <Volume2 {...ICON} />} {reading ? "Stop" : "Repeat"}
        </button>
        <button type="button" className="btn bg-white text-text" onClick={() => void play(at === last ? 0 : at + 1)}>
          {at === last ? "From step 1" : "Next"} {at !== last && <ChevronRight {...ICON} />}
        </button>
      </div>
      {message && (
        <p className="mt-3" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
