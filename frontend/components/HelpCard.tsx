"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { LocateFixed, MapPinCheck, Mic, Phone } from "lucide-react";
import { api } from "@/lib/api";
import { toldAbout, type Told } from "@/lib/family";
import { useAction } from "@/lib/hooks";
import { whereAmI } from "@/lib/place";
import type { CallState } from "@/lib/types";
import { Landscape, Road } from "./Landscape";
import { ErrorLine, ICON } from "./ui";

const SAYS: Record<string, string> = {
  open: "A dispatcher will look at your call.",
  assigned: "Help is being sent to you.",
  en_route: "Help is on the way.",
  on_scene: "Help has reached the patient.",
  needs_help: "The health worker asked for more help.",
  patient_moved: "The patient is being moved.",
  handed_over: "The patient was handed over.",
  closed: "This call is closed.",
};

/** What is happening with a call, in words and numbers. part: how far help has come on its way, 0 to 1. */
export function useHelp(state: CallState | null): { says: string; minutes: number | null; part: number; sent: boolean; names: string } {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  const help = state?.help;
  if (!help) return { says: SAYS.open, minutes: null, part: 0, sent: false, names: "" };
  const coming = help.status === "assigned" || help.status === "en_route";
  const arrives = help.eta_at ? Date.parse(help.eta_at) : 0;
  const left = Date.parse(help.sent_at || "") || 0;
  // The app does not follow anybody's phone. The light moves with the time that was estimated.
  const passed = arrives && left && now ? (now - left) / Math.max(60_000, arrives - left) : help.status === "en_route" ? 0.5 : 0.2;
  return {
    says: SAYS[help.status] || SAYS.open,
    minutes: coming && arrives && now && now - arrives < 30 * 60_000 ? Math.max(0, Math.round((arrives - now) / 60_000)) : null,
    part: help.status === "open" ? 0 : coming ? Math.min(0.92, Math.max(0.06, passed)) : 1,
    sent: help.status !== "open",
    names: help.names.join(" and "),
  };
}

/** One button that gives the team the exact spot, or a line that says they have it. */
export function SharePlace({ state, onChange, className = "btn-soft" }: { state: CallState; onChange: (next: CallState) => void; className?: string }) {
  const action = useAction();
  if (!state.help || state.help.status === "closed") return null;
  if (state.help.shared_place)
    return (
      <p className="flex min-h-[44px] items-center justify-center gap-2 font-bold">
        <MapPinCheck {...ICON} /> Your team has your place
      </p>
    );
  const share = () =>
    void action.run(async () => {
      const { coords } = await whereAmI();
      onChange(await api<CallState>(`/calls/${state.call.id}/location`, { lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy }));
    });
  return (
    <>
      <button type="button" className={`btn w-full ${className}`} disabled={action.busy} onClick={share}>
        <LocateFixed {...ICON} /> {action.busy ? "Finding your place" : "Share my location"}
      </button>
      <ErrorLine>{action.error}</ErrorLine>
    </>
  );
}

/** After a call: night, and help as a light on the road home. */
export function HelpView({ state, menu, onChange, onAgain }: { state: CallState; menu: ReactNode; onChange: (next: CallState) => void; onAgain: () => void }) {
  const { says, minutes, part, sent, names } = useHelp(state);
  const [told, setTold] = useState<Told | null>(null);
  useEffect(() => setTold(toldAbout(state.call.id)), [state.call.id]);
  return (
    <Landscape
      sky="night"
      height={84}
      above={
        <div className="px-6 pb-2 pt-4" aria-live="polite">
          <div className="flex min-h-[48px] items-center justify-between">
            <p className="text-lg font-medium">{minutes === null ? "Your call" : minutes ? "Help is on the way" : "Any moment now"}</p>
            <span className="flex gap-2">
              <button type="button" className="btn btn-sm min-h-[48px] bg-white text-text" onClick={onAgain}>
                <Mic {...ICON} size={18} /> New call
              </button>
              {menu}
            </span>
          </div>
          {minutes ? <p className="mt-3 text-[76px] font-bold leading-none tracking-tighter">{minutes} min</p> : <p className="mt-3 text-[30px] font-bold leading-[1.2] tracking-tight">{says}</p>}
          <p className="mt-2 min-h-[44px] text-lg leading-snug text-[#D3DFF2]">
            {names ? `${names}${minutes === null ? "" : " left for you"}` : sent ? "" : "Keep doing the first aid steps until help comes."}
          </p>
        </div>
      }
    >
      <div className="mx-auto w-full max-w-[420px]">
        <Road part={part} />
      </div>
      <div className="px-4 pb-32">
        <div className="rounded-card bg-surface p-5 text-text">
          {told && (
            <div className="mb-4 flex items-center gap-4">
              <span className="flex shrink-0 pl-2.5" aria-hidden>
                {told.names.slice(0, 3).map((n, i) => (
                  <span key={n} className={`-ml-2.5 flex h-11 w-11 items-center justify-center rounded-full border-[3px] border-white font-bold uppercase ${["bg-[#F4C9A0]", "bg-[#B9DCC8]", "bg-[#BFD3EE]"][i]}`}>
                    {n.slice(0, 1)}
                  </span>
                ))}
              </span>
              <p className="leading-snug">
                <span className="block font-bold">
                  {told.names.join(" and ")} {told.names.length > 1 ? "know" : "knows"}
                </span>
                <span className="text-muted">SMS sent{told.place ? " with your place" : ""}</span>
              </p>
            </div>
          )}
          <SharePlace state={state} onChange={onChange} />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Link href="/aid/" className="btn">
              First aid
            </Link>
            <a href="tel:112" className="btn bg-red text-white">
              <Phone {...ICON} /> Call 112
            </a>
          </div>
        </div>
      </div>
    </Landscape>
  );
}

/** For the team: the pin is where the caller's phone is, not just the middle of a village. */
export function ExactPlace({ metres }: { metres: number | null }) {
  if (metres === null) return null;
  return (
    <p className="mt-1 flex items-center gap-1 font-bold">
      <LocateFixed aria-hidden size={16} className="shrink-0" /> Exact place, within {metres} m
    </p>
  );
}
