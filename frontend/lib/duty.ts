import { isNative } from "./api";
import { SERVER, device, team } from "./team";
import type { Role } from "./types";

/**
 * Ringing for new calls. The Android app rings even when it is closed; see DutyPlugin.java and DutyService.java.
 * A website can only ring while it is open; components/Duty.tsx does that.
 */
export interface Duty {
  on: boolean;
  role: string | null;
  code: string | null;
  battery_ok: boolean; // false: the phone may put the app to sleep
  since?: number; // website only
}
interface DutyPlugin {
  status(): Promise<Duty>;
  start(o: { server: string; code: string; role: string; device: string }): Promise<Duty>;
  stop(): Promise<Duty>;
  askBattery(): Promise<Duty>;
}

let found: DutyPlugin | null = null;
// Wrapped in an object: a plugin answers every name, so a promise would mistake it for another promise.
async function plugin(): Promise<{ duty: DutyPlugin } | null> {
  if (!isNative()) return null;
  if (!found) {
    const { registerPlugin } = await import("@capacitor/core");
    found ||= registerPlugin<DutyPlugin>("Duty"); // two callers can wait for the import at once
  }
  return { duty: found };
}

const KEY = "jv.duty";
const OFF: Duty = { on: false, role: null, code: null, battery_ok: true };
export const webDuty = (): Duty => JSON.parse(window.localStorage.getItem(KEY) || "null") || OFF;

/** Admins can do a dispatcher's work, so they hear the same calls. */
export const dutyRole = (role?: Role) => (role === "asha" ? "asha" : role === "dispatcher" || role === "admin" ? "dispatcher" : null);

export async function dutyStatus(): Promise<Duty> {
  const p = await plugin();
  return p ? p.duty.status() : webDuty();
}

export async function startDuty(role: Role): Promise<Duty> {
  const code = team();
  const hears = dutyRole(role);
  if (!code || !hears) throw new Error("Join a team first");
  const p = await plugin();
  if (p) return p.duty.start({ server: SERVER, code, role: hears, device: device() });
  // Optional here: without it the device still rings, but shows no message outside the page.
  if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
  const duty: Duty = { on: true, role: hears, code, battery_ok: true, since: Date.now() };
  window.localStorage.setItem(KEY, JSON.stringify(duty));
  return duty;
}

export async function stopDuty(): Promise<Duty> {
  const p = await plugin();
  if (p) return p.duty.stop();
  window.localStorage.removeItem(KEY);
  return OFF;
}

export async function askBattery(): Promise<Duty> {
  const p = await plugin();
  return p ? p.duty.askBattery() : webDuty();
}
