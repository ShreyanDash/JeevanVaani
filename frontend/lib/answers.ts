import { QUESTIONS } from "./local/triage";
import type { Lang, Line, Text3 } from "./types";

export const ANSWER: Record<string, Text3> = {
  yes: { en: "Yes", hi: "हां", or: "ହଁ" },
  no: { en: "No", hi: "नहीं", or: "ନା" },
  unsure: { en: "Not sure", hi: "पता नहीं", or: "ଜାଣିନାହିଁ" },
};

/** True for a line that came from a Yes or No button. */
export const isAnswer = (l: Line) => l.source.startsWith("q:");

/** A pressed answer is shown with its question. Everything else is shown as it was said. */
export function lineText(l: Line, lang: Lang = "en"): string {
  const [, id, answer] = isAnswer(l) ? l.source.split(":") : [];
  const q = QUESTIONS.find((x) => x.id === id);
  return q ? `${q.text[lang]} ${ANSWER[answer][lang]}` : l.text;
}
