import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { isNative } from "./api";

export type Theme = "light" | "dark";
const KEY = "jv.look";
const PAGE: Record<Theme, string> = { light: "#F3F6F4", dark: "#0B0D0C" };

/** Pages are dark unless the person chose light. Runs before the first paint, so the page never flashes. */
export const EARLY = `try{if(localStorage.getItem("${KEY}")==="light")delete document.documentElement.dataset.theme}catch(e){}`;

export const savedTheme = (): Theme => (window.localStorage.getItem(KEY) === "light" ? "light" : "dark");

/** Colours the page and the phone's own bars around it. */
export function applyTheme(theme: Theme): void {
  if (theme === "dark") document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAGE[theme]);
  if (isNative()) void SystemBars.setStyle({ style: theme === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}

export function saveTheme(theme: Theme): void {
  window.localStorage.setItem(KEY, theme);
  applyTheme(theme);
}
