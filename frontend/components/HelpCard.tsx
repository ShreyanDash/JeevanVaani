"use client";
import { useEffect, useState } from "react";
import { LocateFixed, MapPinCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { whereAmI } from "@/lib/place";
import type { CallState } from "@/lib/types";
import { Card, ErrorLine, ICON } from "./ui";

const SAYS: Record<string, string> = {
  open: "Your call was received. A dispatcher will look at it.",
  assigned: "Help is being sent to you.",
  en_route: "Help is on the way.",
  on_scene: "Help has reached the patient.",
  needs_help: "The health worker asked for more help.",
  patient_moved: "The patient is being moved.",
  handed_over: "The patient was handed over.",
  closed: "This call is closed.",
};
const ORDER = ["open", "assigned", "en_route", "on_scene"];

/** What is happening with the caller's call, and a button to share where they are. */
export function HelpCard({ state, onChange }: { state: CallState; onChange: (next: CallState) => void }) {
  const action = useAction();
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  const { help } = state;
  if (!help) return null;

  const step = ORDER.includes(help.status) ? ORDER.indexOf(help.status) : ORDER.length - 1;
  const coming = help.status === "assigned" || help.status === "en_route";
  const minutes = help.eta_at && now ? Math.round((Date.parse(help.eta_at) - now) / 60_000) : null;

  const share = () =>
    void action.run(async () => {
      const { coords } = await whereAmI();
      onChange(await api<CallState>(`/calls/${state.call.id}/location`, { lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy }));
    });

  return (
    <Card title="Your call">
      <div aria-live="polite">
        {state.incident && (
          <>
            <div className="mb-3 flex gap-1.5" aria-hidden>
              {ORDER.map((s, n) => (
                <span key={s} className={`h-2.5 flex-1 rounded-full ${n <= step ? "bg-accent" : "bg-border"}`} />
              ))}
            </div>
            <p className="text-lg font-extrabold">{SAYS[help.status] || SAYS.open}</p>
            {coming && minutes !== null && <p className="font-bold text-accent">{minutes > 0 ? `About ${minutes} min` : "Any moment now"}</p>}
            {!!help.names.length && <p className="text-meta text-muted">{help.names.join(", ")} (made up for this demo)</p>}
          </>
        )}
      </div>
      {help.shared_place ? (
        <p className="mt-3 flex items-center gap-2 font-bold text-green-ink">
          <MapPinCheck {...ICON} /> Your place is shared
        </p>
      ) : (
        help.status !== "closed" && (
          <>
            <button type="button" className="btn btn-soft mt-3 w-full" disabled={action.busy} onClick={share}>
              <LocateFixed {...ICON} /> {action.busy ? "Finding your place" : "Share my location"}
            </button>
            <p className="mt-2 text-center text-label text-muted">Your team will see the exact spot.</p>
          </>
        )
      )}
      <ErrorLine>{action.error}</ErrorLine>
    </Card>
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
