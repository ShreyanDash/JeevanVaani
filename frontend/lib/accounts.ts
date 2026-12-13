import type { Role, User } from "./types";

export interface Account {
  role: Role;
  title: string;
  detail: string;
}

export const ACCOUNTS: Account[] = [
  { role: "caller", title: "Caller", detail: "Ask for help with your voice" },
  { role: "dispatcher", title: "Dispatcher", detail: "See calls and send help" },
  { role: "asha", title: "ASHA worker", detail: "Go to the patient" },
  { role: "admin", title: "Admin", detail: "Teach the system, see results" },
  { role: "auditor", title: "Auditor", detail: "Check privacy and activity" },
];
export const titleOf = (role?: Role) => ACCOUNTS.find((a) => a.role === role)?.title || "";

export const HOME: Record<Role, string> = {
  caller: "/demo/",
  dispatcher: "/dispatch/",
  asha: "/asha/",
  admin: "/admin/",
  auditor: "/security/",
};

/** What each role may do. Same table as backend/app/security.py, for the parts the app uses. */
export const PERMISSIONS: Record<string, Role[]> = {
  "call.start": ["caller", "dispatcher", "admin"],
  "call.any": ["dispatcher", "admin"],
  "transcript.flag": ["dispatcher", "admin"],
  "incident.list": ["dispatcher", "asha", "admin", "auditor"],
  "incident.assign": ["dispatcher", "admin"],
  "incident.edit": ["dispatcher", "admin"],
  "incident.note": ["dispatcher", "asha", "admin"],
  "incident.close": ["dispatcher", "admin"],
  "field.update": ["asha", "dispatcher", "admin"],
  "triage.override": ["dispatcher", "admin"],
  "location.exact": ["dispatcher", "asha", "admin"],
  "resources.view": ["dispatcher", "asha", "admin", "auditor"],
  "alerts.view": ["dispatcher", "asha", "admin"],
  "feedback.view": ["dispatcher", "admin", "auditor"],
  "models.view": ["dispatcher", "admin", "auditor"],
  "models.manage": ["admin"],
  "audit.view": ["admin", "auditor"],
  "security.view": ["caller", "dispatcher", "asha", "admin", "auditor"],
};

export const KEY = "jv.me";

/** The name typed on the first screen and the role in use. Both stay on this device. */
export function savedUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const { name, role } = JSON.parse(window.localStorage.getItem(KEY) || "null") as { name: string; role: Role };
    if (!name || !HOME[role]) return null;
    return { name, role, permissions: Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].includes(role)) };
  } catch {
    return null;
  }
}

export function saveUser(name: string, role: Role): void {
  window.localStorage.setItem(KEY, JSON.stringify({ name: name.trim().slice(0, 40), role }));
}
