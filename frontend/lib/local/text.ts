/** Small helpers that make JavaScript treat text and numbers the way the Python reference does. */

// JavaScript's \b and \w only know English letters.
const W = "[\\p{L}\\p{N}_]";
export const B = `(?:(?<!${W})(?=${W})|(?<=${W})(?!${W}))`;

const DROP = /['’‘`​‌‍﻿]/g;
export const TOKEN = /[^\s.,;:!?।॥"“”()[\]{}/…|\-–—]+/gu;

export const normalise = (text: string) => text.normalize("NFC").replace(DROP, "").toLowerCase();
export const words = (text: string): string[] => normalise(text).match(TOKEN) || [];

/** Rounds halves to the even digit, and only when the half is exact. */
export function round(x: number, digits = 0): number {
  const scaled = x * 10 ** digits;
  if (Math.abs(scaled % 1) === 0.5 && Number.isInteger(x * 1024)) return (2 * Math.round(scaled / 2)) / 10 ** digits;
  return Number(x.toFixed(digits));
}

/** A pattern part that ignores case while the rest of the expression does not. Leaves escapes alone. */
export const anyCase = (source: string) =>
  source.replace(/\\.|[a-z]/gi, (m) => (m.length === 1 ? `[${m.toLowerCase()}${m.toUpperCase()}]` : m));

export const stamp = (ms: number) => {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
