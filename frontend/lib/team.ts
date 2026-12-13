export const SERVER = "https://jeevanvaani-805e-default-rtdb.asia-southeast1.firebasedatabase.app";

/** Phones with the same team code share calls. Without a code, everything stays on this phone. */
const KEY = "jv.team";
const DEVICE = "jv.device";
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32, without I, O, 0 and 1, which look alike

function random(length: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => LETTERS[n % LETTERS.length]).join("");
}

/** The website, for phones and computers without the Android app. */
export const SITE = "https://jeevanvaani-805e.web.app";
/** The part after # is not sent to the website. */
export const teamLink = (code: string) => `${SITE}/#team=${code}`;
export function linkedCode(): string | null {
  const code = cleanCode(/^#team=([\w-]+)$/.exec(window.location.hash)?.[1] || "");
  return validCode(code) ? code : null;
}

export const newCode = () => random(8);
export const cleanCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
export const validCode = (code: string) => /^[A-HJ-NP-Z2-9]{8}$/.test(code);
export const showCode = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

export function team(): string | null {
  const code = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
  return code && validCode(code) ? code : null;
}
export function setTeam(code: string | null): void {
  if (code) window.localStorage.setItem(KEY, code);
  else window.localStorage.removeItem(KEY);
}

/** A random label for this phone, so it knows which calls it started. It says nothing about the phone or the person. */
export function device(): string {
  let id = window.localStorage.getItem(DEVICE);
  if (!id) window.localStorage.setItem(DEVICE, (id = random(8)));
  return id;
}
