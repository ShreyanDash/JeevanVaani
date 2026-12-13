"use client";
import { useEffect, useRef, useState } from "react";
import { BellOff, BellRing, X } from "lucide-react";
import { isNative } from "@/lib/api";
import { askBattery, dutyRole, dutyStatus, startDuty, stopDuty, webDuty, type Duty } from "@/lib/duty";
import { useAction, useLive } from "@/lib/hooks";
import { device, team } from "@/lib/team";
import type { Role } from "@/lib/types";
import { ErrorLine, ICON } from "./ui";

const PAUSED = "jv.duty.paused";

/** After a change of role or team, ring for the new one. Roles without calls to hear, such as Caller, pause it. */
export function useKeepDuty(role?: Role): void {
  useEffect(() => {
    if (!role) return;
    const able = !!dutyRole(role) && !!team();
    void dutyStatus()
      .then(async (d) => {
        const wanted = d.on || window.localStorage.getItem(PAUSED) === team();
        if (!wanted || (d.on && d.role === dutyRole(role) && d.code === team())) return;
        if (able) {
          await startDuty(role);
          window.localStorage.removeItem(PAUSED);
          window.dispatchEvent(new Event("jv-duty"));
        } else {
          if (team()) window.localStorage.setItem(PAUSED, team() || "");
          await stopDuty();
        }
      })
      .catch(() => undefined); // the card shows what is really on
  }, [role]);
}

/** Turns ringing on and off for this device. Calls only arrive from other devices with a team, so it hides without one. */
export function DutyCard({ role }: { role?: Role }) {
  const [duty, setDuty] = useState<Duty | null>(null);
  const action = useAction();
  useEffect(() => {
    const check = () => void dutyStatus().then(setDuty).catch(() => undefined);
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("jv-duty", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("jv-duty", check);
    };
  }, []);
  if (!duty || !role || !dutyRole(role) || !team()) return null;

  const set = (work: () => Promise<Duty>) => void action.run(async () => setDuty(await work()));
  const turnOn = async () => {
    const next = await startDuty(role);
    setDuty(next);
    return next.battery_ok ? next : askBattery();
  };
  const closed = isNative();
  return (
    <section className="card mb-4 p-4">
      <div className="flex items-center gap-4">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${duty.on ? "tile" : "bg-raised text-muted"}`}>
          {duty.on ? <BellRing {...ICON} /> : <BellOff {...ICON} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold">{duty.on ? "You are on duty" : "You are off duty"}</p>
          <p className="text-meta text-muted">
            {!duty.on ? "Turn on to ring for new calls." : closed ? "This phone rings, even when the app is closed." : "Rings while this page is open."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={duty.on}
          aria-label="On duty"
          disabled={action.busy}
          onClick={() => set(duty.on ? stopDuty : turnOn)}
          className={`h-9 w-16 shrink-0 rounded-full p-1 transition ${duty.on ? "bg-accent" : "bg-border-strong"}`}
        >
          <span className={`block h-7 w-7 rounded-full bg-white transition ${duty.on ? "translate-x-7" : ""}`} />
        </button>
      </div>
      {duty.on && !duty.battery_ok && (
        <button type="button" className="btn btn-soft btn-sm mt-3 w-full" disabled={action.busy} onClick={() => set(askBattery)}>
          Keep ringing when the phone sleeps
        </button>
      )}
      <ErrorLine>{action.error}</ErrorLine>
    </section>
  );
}

// ---- ringing in a browser ----

let sound: AudioContext | null = null;
/** Browsers allow sound only after the person has touched the page. */
function allowSound(): void {
  sound ||= new AudioContext();
  if (sound.state === "suspended") void sound.resume();
}
function beep(): void {
  navigator.vibrate?.([400, 150, 400]);
  if (sound?.state !== "running") return;
  for (const [at, pitch] of [[0, 880], [0.22, 1170], [0.44, 880], [0.66, 1170]]) {
    const tone = sound.createOscillator();
    const volume = sound.createGain();
    tone.frequency.value = pitch;
    volume.gain.value = 0.35;
    tone.connect(volume).connect(sound.destination);
    tone.start(sound.currentTime + at);
    tone.stop(sound.currentTime + at + 0.18);
  }
}

interface Ring {
  id: number;
  title: string;
  place: string;
  href: string;
  red: boolean;
}
const SEEN = "jv.duty.seen";

/** On every page of the website: rings and shows a bar when an urgent call comes in. The Android app has its own. */
export function WebRinger() {
  const [ring, setRing] = useState<Ring | null>(null);
  const busy = useRef(false);

  const look = async () => {
    if (isNative() || busy.current || !webDuty().on) return;
    busy.current = true;
    try {
      const { load } = await import("@/lib/local/store");
      const duty = webDuty();
      const seen = Number(window.sessionStorage.getItem(SEEN)) || (duty.since || 0) * 4096;
      const last = load()
        .alerts.filter((a) => a.id > seen && a.to_role === duty.role && a.from !== device())
        .pop();
      if (!last) return;
      window.sessionStorage.setItem(SEEN, String(last.id));
      const next = { id: last.id, title: `${last.level || "New"}: ${last.title}`, place: last.place || "Place not known yet", href: last.to_role === "asha" ? "/asha/" : `/console/?id=${last.incident_id}`, red: last.level === "RED" };
      setRing(next);
      if (document.hidden && "Notification" in window && Notification.permission === "granted") {
        const worker = await navigator.serviceWorker?.getRegistration();
        await worker?.showNotification(next.title, { body: `${next.place}. Demo call.`, tag: "ring", data: next.href, icon: "/icon-192.png" });
      }
    } finally {
      busy.current = false;
    }
  };
  useLive(() => void look());
  useEffect(() => {
    if (isNative()) return;
    window.addEventListener("pointerdown", allowSound);
    return () => window.removeEventListener("pointerdown", allowSound);
  }, []);

  useEffect(() => {
    if (!ring) return;
    beep();
    const again = ring.red ? setInterval(beep, 2000) : undefined;
    const quiet = setTimeout(() => clearInterval(again), 60_000);
    return () => {
      clearInterval(again);
      clearTimeout(quiet);
    };
  }, [ring]);

  if (!ring) return null;
  return (
    <div role="alert" className={`no-print line-in mx-auto mb-4 flex max-w-[640px] items-center gap-3 rounded-card p-4 ${ring.red ? "bg-red text-white" : "bg-accent text-on-accent"}`}>
      <BellRing {...ICON} className="shrink-0" />
      <a href={ring.href} className="min-w-0 flex-1">
        <span className="block font-extrabold">{ring.title}</span>
        <span className="block text-meta">{ring.place}. Press to open.</span>
      </a>
      <button type="button" aria-label="Stop ringing" className="flex h-11 w-11 shrink-0 items-center justify-center" onClick={() => setRing(null)}>
        <X {...ICON} />
      </button>
    </div>
  );
}
