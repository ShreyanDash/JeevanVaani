"use client";
import { useEffect, useRef, useState } from "react";
import { Repeat2, SkipForward, Square, Volume2 } from "lucide-react";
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
export function Steps({ text, lang, mic, silent, hold, onMic }: {
  text: string;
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
  return (
    <div>
      <ol className="flex flex-col gap-1">
        {list.map((s, i) => (
          <li key={i} aria-current={i === at ? "step" : undefined} className={`flex gap-3 rounded-[20px] px-3 py-2 text-lg ${i === at ? "tile font-bold !text-text" : "text-muted"}`}>
            <span className={`w-4 shrink-0 font-extrabold ${i === at ? "text-accent" : ""}`}>{i + 1}</span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-soft mt-3 w-full" onClick={() => (reading ? stop() : void play(at === last ? 0 : at))}>
        {reading ? <Square {...ICON} /> : <Volume2 {...ICON} />} {reading ? "Stop reading" : "Read the steps to me"}
      </button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" className="btn" onClick={() => void play(at)}>
          <Repeat2 {...ICON} /> Repeat
        </button>
        <button type="button" className="btn" disabled={at === last} onClick={() => void play(at + 1)}>
          <SkipForward {...ICON} /> Next
        </button>
      </div>
      {message && (
        <p className="mt-2 text-meta text-muted" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
