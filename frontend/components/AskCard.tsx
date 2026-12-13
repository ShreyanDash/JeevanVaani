"use client";
import { useEffect } from "react";
import { Volume2 } from "lucide-react";
import { ANSWER } from "@/lib/answers";
import type { Lang, Question } from "@/lib/types";
import { ICON } from "./ui";

/** One danger question at a time, with big buttons. quiet: do not read it aloud by itself, because the microphone would hear it. */
export function AskCard({ question, lang, quiet, busy, onAnswer, onRead }: {
  question: Question;
  lang: Lang;
  quiet: boolean;
  busy: boolean;
  onAnswer: (answer: "yes" | "no" | "unsure") => void;
  onRead: (text: string, asked: boolean) => void;
}) {
  const text = question.text[lang];
  useEffect(() => {
    if (!quiet) onRead(text, false);
  }, [question.id]); // once for each question, not again when the language or the microphone changes
  return (
    <section key={question.id} className="card line-in mt-3 !border-accent p-[18px]" aria-label="Quick question" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-title leading-snug">{text}</h2>
          {lang !== "en" && <p className="mt-0.5 text-meta text-muted">{question.text.en}</p>}
        </div>
        <button type="button" className="btn btn-icon knob" aria-label="Listen to the question" onClick={() => onRead(text, true)}>
          <Volume2 {...ICON} />
        </button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {(["yes", "no"] as const).map((a) => (
          <button key={a} type="button" className="btn min-h-[60px] text-title font-extrabold" disabled={busy} onClick={() => onAnswer(a)}>
            {ANSWER[a][lang]}
          </button>
        ))}
        <button type="button" className="btn min-h-[60px] px-1 leading-tight text-muted" disabled={busy} onClick={() => onAnswer("unsure")}>
          {ANSWER.unsure[lang]}
        </button>
      </div>
    </section>
  );
}
