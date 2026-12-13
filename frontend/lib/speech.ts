"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { isNative } from "./api";
import type { Lang } from "./types";
import recorded from "./voices.json";

export const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", or: "or-IN" };
export const LANG_NAME: Record<Lang, string> = { en: "English", hi: "Hindi", or: "Odia" };

// The Web Speech API is not in TypeScript's DOM types.
interface WebResult {
  isFinal: boolean;
  0: { transcript: string; confidence: number };
}
interface WebRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<WebResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type WebCtor = new () => WebRecognition;

function webCtor(): WebCtor | null {
  const w = window as unknown as { SpeechRecognition?: WebCtor; webkitSpeechRecognition?: WebCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

type OnChunk = (text: string, confidence: number) => void;
const PAUSE_MS = 900;
const NATIVE_CONFIDENCE = 0.8; // Android's plugin does not report one

/**
 * Sends a line as soon as the caller pauses, instead of waiting for the recogniser to finish the whole sentence.
 * If the recogniser later extends that line, only the new words are sent.
 */
class Committer {
  private sent = "";
  private latest = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private out: OnChunk) {}

  partial(text: string, confidence: number): void {
    this.latest = text.trim();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(confidence), PAUSE_MS);
  }
  flush(confidence: number): void {
    const text = this.latest;
    if (!text || text === this.sent) return;
    // When the recogniser rewrote its earlier words, send the whole line again: a repeat is safer than a gap.
    const fresh = this.sent && text.startsWith(`${this.sent} `) ? text.slice(this.sent.length).trim() : text;
    this.sent = text;
    if (fresh) this.out(fresh, confidence);
  }
  final(text: string, confidence: number): void {
    clearTimeout(this.timer);
    if (text.trim()) this.latest = text.trim();
    this.flush(confidence);
    this.sent = "";
    this.latest = "";
  }
  finish(confidence: number): void {
    this.final("", confidence);
  }
}

export interface Speech {
  supported: boolean | null;
  active: boolean;
  partial: string;
  error: string | null;
  start: (lang: Lang) => Promise<void>;
  stop: () => void;
}

export function useSpeech(onChunk: OnChunk): Speech {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [active, setActive] = useState(false);
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const out = useRef(onChunk);
  out.current = onChunk;
  const teardown = useRef<(() => void) | null>(null);

  useEffect(() => {
    let alive = true;
    if (isNative()) {
      void import("@capacitor-community/speech-recognition")
        .then(({ SpeechRecognition }) => SpeechRecognition.available())
        .then((r) => alive && setSupported(r.available))
        .catch(() => alive && setSupported(false));
    } else {
      setSupported(webCtor() !== null);
    }
    return () => {
      alive = false;
      teardown.current?.();
    };
  }, []);

  const startWeb = useCallback((lang: Lang) => {
    const Ctor = webCtor();
    if (!Ctor) {
      setError("This browser has no speech recognition. Use Chrome or Edge, or type the caller's words.");
      return;
    }
    const rec = new Ctor();
    let on = true;
    const committer = new Committer((t, c) => out.current(t, c));
    rec.lang = LOCALE[lang];
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const conf = r[0].confidence || NATIVE_CONFIDENCE; // Chrome reports 0 while it is still guessing
        if (r.isFinal) {
          committer.final(r[0].transcript, conf);
          setPartial("");
        } else {
          committer.partial(r[0].transcript, conf);
          setPartial(r[0].transcript);
        }
      }
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      on = false;
      setActive(false);
      setError(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "The microphone is blocked. Allow it in the browser, or type the caller's words."
          : e.error === "network"
            ? "Speech recognition needs the internet in this browser. Type the caller's words instead."
            : e.error === "language-not-supported"
              ? `This browser cannot recognise ${LANG_NAME[lang]}. Pick another language, or type.`
              : `Speech recognition stopped (${e.error}).`,
      );
    };
    rec.onend = () => {
      committer.finish(NATIVE_CONFIDENCE);
      setPartial("");
      if (on) setTimeout(() => on && rec.start(), 150);
    };
    rec.start();
    setActive(true);
    teardown.current = () => {
      on = false;
      rec.stop();
      teardown.current = null;
    };
  }, []);

  const startNative = useCallback(async (lang: Lang) => {
    const { SpeechRecognition } = await import("@capacitor-community/speech-recognition");
    const permission = await SpeechRecognition.requestPermissions();
    if (permission.speechRecognition !== "granted") {
      setError("The microphone is blocked. Allow it in Android Settings, or type the caller's words.");
      return;
    }
    let on = true;
    let restarting = false;
    const handles: PluginListenerHandle[] = [];
    const committer = new Committer((t, c) => out.current(t, c));
    const listen = () =>
      SpeechRecognition.start({ language: LOCALE[lang], partialResults: true, popup: false, maxResults: 1 }).catch((e: Error) => {
        if (on) setError(e.message);
      });
    const restart = (delay: number) => {
      if (restarting || !on) return;
      restarting = true;
      setTimeout(() => {
        restarting = false;
        committer.finish(NATIVE_CONFIDENCE);
        setPartial("");
        if (on) void listen();
      }, delay);
    };
    handles.push(
      await SpeechRecognition.addListener("partialResults", ({ matches }) => {
        const text = matches?.[0] || "";
        committer.partial(text, NATIVE_CONFIDENCE);
        setPartial(text);
      }),
      // "stopped" comes before the last result, so wait a moment before starting again or that result is lost.
      await SpeechRecognition.addListener("listeningState", ({ status }) => status === "stopped" && restart(800)),
    );
    // After a silence error the plugin sends no event at all, so ask it every two seconds.
    const watchdog = setInterval(() => {
      void SpeechRecognition.isListening().then((r) => !r.listening && restart(400));
    }, 2000);
    teardown.current = () => {
      on = false;
      clearInterval(watchdog);
      void SpeechRecognition.stop(); // this promise never settles in 8.0.0: do not await it
      setTimeout(() => {
        committer.finish(NATIVE_CONFIDENCE);
        handles.forEach((h) => void h.remove());
      }, 900);
      teardown.current = null;
    };
    await listen();
    setActive(true);
  }, []);

  const start = useCallback(
    async (lang: Lang) => {
      teardown.current?.();
      setError(null);
      setPartial("");
      try {
        if (isNative()) await startNative(lang);
        else startWeb(lang);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [startNative, startWeb],
  );

  const stop = useCallback(() => {
    teardown.current?.();
    setActive(false);
    setPartial("");
  }, []);

  return { supported, active, partial, error, start, stop };
}

async function webVoice(lang: Lang): Promise<SpeechSynthesisVoice | null> {
  let voices = window.speechSynthesis.getVoices();
  if (!voices.length) {
    await new Promise<void>((done) => {
      window.speechSynthesis.addEventListener("voiceschanged", () => done(), { once: true });
      setTimeout(done, 800);
    });
    voices = window.speechSynthesis.getVoices();
  }
  return voices.find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(lang)) || null;
}

const RECORDED: Record<string, string> = recorded;
let playing: HTMLAudioElement | null = null;

/** True when this exact text has a Gnani.ai recording inside the app. */
export const isRecorded = (text: string) => text in RECORDED;

/** Plays the recording. False when there is none or it will not play, and the device's own voice is used. */
async function playRecorded(text: string): Promise<boolean> {
  if (!isRecorded(text)) return false;
  try {
    // A whole file, because iPhones refuse audio that the offline copy serves in one piece.
    const file = await fetch(`/voice/${RECORDED[text]}`);
    if (!file.ok) return false;
    const url = URL.createObjectURL(await file.blob());
    const audio = new Audio(url);
    playing = audio;
    return await new Promise<boolean>((done) => {
      const end = (ok: boolean) => {
        URL.revokeObjectURL(url);
        if (playing === audio) playing = null;
        done(ok);
      };
      audio.onended = audio.onpause = () => end(true);
      audio.onerror = () => end(false);
      audio.play().catch(() => end(false));
    });
  } catch {
    return false;
  }
}

/** Reads text aloud. ok is false when the device has no voice, and the dispatcher must read from the screen. */
export async function speak(text: string, lang: Lang): Promise<{ ok: boolean; message: string }> {
  const none = { ok: false, message: `No ${LANG_NAME[lang]} voice on this device. Read it out from the screen.` };
  stopSpeaking();
  if (await playRecorded(text)) return { ok: true, message: "Read aloud." };
  try {
    if (isNative()) {
      const { TextToSpeech } = await import("@capacitor-community/text-to-speech");
      if (!(await TextToSpeech.isLanguageSupported({ lang: LOCALE[lang] })).supported) return none;
      await TextToSpeech.speak({ text, lang: LOCALE[lang], rate: 0.9 });
      return { ok: true, message: "Read aloud." };
    }
    if (!("speechSynthesis" in window)) return none;
    const voice = await webVoice(lang);
    if (!voice) return none;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.9;
    return await new Promise((done) => {
      u.onend = () => done({ ok: true, message: "Read aloud." });
      u.onerror = (e) =>
        done(e.error === "canceled" || e.error === "interrupted" ? { ok: true, message: "Stopped." } : { ok: false, message: "The voice failed. Read it out from the screen." });
      window.speechSynthesis.speak(u);
    });
  } catch {
    return none;
  }
}

export function stopSpeaking(): void {
  playing?.pause();
  if (isNative()) void import("@capacitor-community/text-to-speech").then(({ TextToSpeech }) => TextToSpeech.stop());
  else window.speechSynthesis?.cancel();
}
