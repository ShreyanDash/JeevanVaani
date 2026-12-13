import { B, anyCase } from "./text";
import list from "./data/words.json";

/** Removes names and numbers. Runs before anything is saved. Same rules as backend/app/redaction.py. */
const D = "\\p{Nd}";
const PHONE = new RegExp(`(?<!${D})(?:(?:\\+?91|0)[\\s\\-]?)?[6-9६-९୬-୯](?:[\\s\\-]?${D}){9}(?!${D})`, "gu");
const AADHAAR = new RegExp(`(?<!${D})${D}{4}[\\s\\-]${D}{4}[\\s\\-]${D}{4}(?!${D})`, "gu");
const ACCOUNT = new RegExp(`(?<!${D})${D}{9,18}(?!${D})`, "gu");
const PAN = new RegExp(`${B}[A-Za-z]{5}${D}{4}[A-Za-z]${B}`, "gu");
const OTP = new RegExp(
  `${B}((?:otp|o\\.t\\.p\\.?|one time password|verification code|pin code|pin)(?:\\s+(?:is|hai|number|heuchi|:))*\\s*[:#\\-]?\\s*)${D}(?:[\\s\\-]?${D}){3,7}(?!${D})`,
  "giu",
);
const HOUSE = new RegExp(
  `${B}((?:house|ghar|plot|flat|quarter|door|makaan|makan|ghara)\\s*(?:no\\.?|number|nambar|num|#)\\s*(?:is|hai)?\\s*[:#\\-]?\\s*)${D}+(?:\\s?[\\-\\/]\\s?${D}+|[A-Za-z]${B})?`,
  "giu",
);
const DIGIT =
  "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|tin|char|chaar|paanch|panch|chhe|chhah|cheh|saat|sat|aath|aat|nau)";
const SPOKEN = new RegExp(`${B}${DIGIT}(?:[\\s,\\-]+${DIGIT}){7,}${B}`, "giu");

const WORD = '[^\\s\\p{Nd}.,;:!?।"()\\[\\]]+';
const START = "(?<![\\p{L}\\p{N}_])";
const NAME_CUE = new RegExp(
  `(?<cue>${START}(?:(?:my|her|his|patient|patient's|caller)\\s+name(?:\\s+is|'s)?|` +
    "(?:mera|meri|uska|uski|unka|patient ka|hamara)\\s+(?:naam|nam)(?:\\s+(?:hai|he))?|" +
    "(?:mo|tanka|tankara|taa|ama)\\s+(?:naa|naan|nama|na(?=\\s+[A-Z]))(?:\\s+(?:heuchi|hela))?|" +
    `(?:मेरा|उसका|उनका)\\s+नाम|ମୋ\\s+(?:ନାଁ|ନାମ|ନା))\\s+)(?<n1>${WORD})(?<rest>\\s+${WORD})?`,
  "giu",
);
const NAME = "(?<name>[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)";
const LOOSE = new RegExp(
  `(?<cue>${START}${anyCase("(?:i am|i'm|this is|main|mu)")}\\s+)${NAME}(?=\\s+${anyCase("(?:speaking|calling|bol|kahuchi|from|se)")}${B})`,
  "gu",
);
const HONORIFIC = new RegExp(`(?<cue>${START}${anyCase("(?:mr|mrs|ms|dr|shri|shrimati|smt|sri)")}\\.?\\s+)${NAME}`, "gu");
const STOP = new Set(list.name_stop);
const LOOSE_STOP = new Set(list.loose_stop);

type Groups = Record<string, string | undefined>;
const groups = (args: unknown[]) => args[args.length - 1] as Groups;

export function redact(text: string): string {
  if (!text) return text;
  return text
    .replace(OTP, "$1[OTP]")
    .replace(HOUSE, "$1[HOUSE]")
    .replace(AADHAAR, "[ID]")
    .replace(PHONE, "[PHONE]")
    .replace(SPOKEN, "[PHONE]")
    .replace(PAN, "[PAN]")
    .replace(ACCOUNT, "[ACCOUNT]")
    .replace(NAME_CUE, (all: string, ...args: unknown[]) => {
      const g = groups(args);
      const first = g.n1 || "";
      if (STOP.has(first.toLowerCase()) || first.startsWith("[")) return all;
      const second = (g.rest || "").trim();
      // A second word is a surname only when it is capitalised.
      const surname = /^\p{Lu}/u.test(second) && !STOP.has(second.toLowerCase());
      return `${g.cue}[NAME]${surname ? "" : g.rest || ""}`;
    })
    .replace(LOOSE, (all: string, ...args: unknown[]) => {
      const g = groups(args);
      return LOOSE_STOP.has((g.name || "").split(/\s+/)[0]) ? all : `${g.cue}[NAME]`;
    })
    .replace(HONORIFIC, (_: string, ...args: unknown[]) => `${groups(args).cue}[NAME]`);
}
