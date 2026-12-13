"use client";
import { useCallback, useEffect, useState } from "react";
import type { Lang } from "./types";

const KEY = "jv.lang";
export const OWN_NAME: Record<Lang, string> = { or: "ଓଡ଼ିଆ", hi: "हिन्दी", en: "English" };
export const LANGS: Lang[] = ["or", "hi", "en"];

/** The language this person uses, remembered on the device. */
export function useLang(): [Lang, (l: Lang) => void] {
  const [lang, set] = useState<Lang>("hi");
  useEffect(() => {
    const saved = window.localStorage.getItem(KEY) as Lang | null;
    if (saved && LANGS.includes(saved)) set(saved);
  }, []);
  const save = useCallback((l: Lang) => {
    window.localStorage.setItem(KEY, l);
    set(l);
  }, []);
  return [lang, save];
}
