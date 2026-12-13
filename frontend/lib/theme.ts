import { SystemBars, SystemBarsStyle, SystemBarType } from "@capacitor/core";
import { isNative } from "./api";

/** Day and night colours. "dark" is the night. */
export type Theme = "light" | "dark";
const KEY = "jv.sky";
const TOP: Record<Theme, string> = { light: "#BFE0E4", dark: "#0A152C" };

/** Day, unless the person chose night. Runs before the first paint, so the page never flashes. */
export const EARLY = `try{if(localStorage.getItem("${KEY}")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;

export const savedTheme = (): Theme => (window.localStorage.getItem(KEY) === "dark" ? "dark" : "light");

/** light: white clock and battery, for a dark sky behind them. ground: the same for the phone's own buttons at the bottom. */
export function bars(light: boolean, ground = light): void {
  if (!isNative()) return;
  const style = (white: boolean) => (white ? SystemBarsStyle.Dark : SystemBarsStyle.Light);
  void SystemBars.setStyle({ style: style(light), bar: SystemBarType.StatusBar }).catch(() => undefined);
  void SystemBars.setStyle({ style: style(ground), bar: SystemBarType.NavigationBar }).catch(() => undefined);
}

/** Colours the page and the phone's own bars around it. */
export function applyTheme(theme: Theme): void {
  if (theme === "dark") document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", TOP[theme]);
  bars(theme === "dark");
}

export function saveTheme(theme: Theme): void {
  window.localStorage.setItem(KEY, theme);
  applyTheme(theme);
}
