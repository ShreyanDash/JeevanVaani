"use client";
import { useMemo, useState } from "react";
import MapView, { type Pin } from "@/components/MapView";
import { Shell } from "@/components/Shell";
import { ErrorLine } from "@/components/ui";
import { sentence } from "@/lib/format";
import { useApi, useLive, useSession } from "@/lib/hooks";
import type { Resources, Summary } from "@/lib/types";

const COVER_KM = 5;
const KEY: [letter: string, colour: string, name: string][] = [
  ["", "bg-red", "Call"],
  ["H", "bg-[#2563EB]", "Hospital"],
  ["A", "bg-[#0A7A7A]", "ASHA worker"],
  ["V", "bg-[#6545E2]", "Ambulance"],
];

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export default function MapPage() {
  const session = useSession();
  const on = !!session.user;
  const resources = useApi<Resources>(on ? "/resources" : null, 30000);
  const incidents = useApi<Summary[]>(on ? "/incidents" : null, 15000);
  const [gaps, setGaps] = useState(false);
  const [away, setAway] = useState(false);
  useLive(() => void incidents.reload());
  const r = resources.data;
  const canOpen = session.user?.permissions.includes("incident.assign");

  const uncovered = useMemo(() => {
    if (!r) return [];
    return r.villages
      .map((v) => ({
        ...v,
        noAsha: !r.ashas.some((a) => a.coverage.includes(v.name)),
        far: Math.min(...r.facilities.filter((f) => f.capabilities.includes("bemoc")).map((f) => km(v, f))) > COVER_KM,
      }))
      .filter((v) => v.noAsha || v.far);
  }, [r]);

  const pins = useMemo<Pin[]>(() => {
    if (!r) return [];
    return [
      ...r.villages.map((v) => ({ id: v.name, lat: v.lat, lng: v.lng, label: v.name, kind: "village" as const })),
      ...r.facilities.map((f) => ({ ...f, label: `${f.name}: ${f.capabilities.join(", ") || "basic care"}`, kind: "facility" as const })),
      ...r.ashas.map((a) => ({ ...a, label: `${a.name}: covers ${a.coverage.join(", ")}`, kind: "asha" as const })),
      ...r.ambulances.map((a) => ({ ...a, label: `${a.name}: ${a.available ? "free" : "busy"}`, kind: "ambulance" as const })),
      ...(incidents.data || []).flatMap((i) =>
        i.lat && i.lng && i.status !== "closed"
          ? [
              {
                id: i.id,
                lat: i.lat,
                lng: i.lng,
                label: `${i.id} ${i.level || "LISTENING"}: ${sentence(i.label)}`,
                kind: "incident" as const,
                level: i.level,
                href: canOpen ? `/console/?id=${i.id}` : `/incidents/?id=${i.id}`,
              },
            ]
          : [],
      ),
    ];
  }, [r, incidents.data, canOpen]);

  // A caller who shared a real place can be far from the made-up villages.
  const far = r && pins.find((p) => p.kind === "incident" && km(p, r.center) > 60);
  const masked = incidents.data?.some((i) => i.location_masked);
  return (
    <Shell session={session} permission="resources.view" title="Map">
      <div className="mb-3">
        <div className="flex flex-wrap gap-2">
          {far && (
            <button type="button" className="chip" aria-pressed={away} onClick={() => setAway(!away)}>
              Far call
            </button>
          )}
          <button type="button" className="chip" aria-pressed={gaps} onClick={() => setGaps(!gaps)}>
            Show gaps in care
          </button>
        </div>
      </div>
      <ErrorLine>{resources.error || incidents.error}</ErrorLine>
      <div className="card h-[56dvh] overflow-hidden lg:h-[66dvh]">
        {r && (
          <MapView
            pins={pins}
            center={away && far ? far : r.center}
            zoom={12}
            circles={gaps ? r.facilities.filter((f) => f.capabilities.includes("bemoc")).map((f) => ({ lat: f.lat, lng: f.lng, radius: COVER_KM * 1000 })) : []}
          />
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-meta font-bold">
        {KEY.map(([letter, colour, name]) => (
          <li key={name} className="flex items-center gap-2">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-label font-extrabold text-white ${colour}`}>{letter}</span>
            {name}
          </li>
        ))}
      </ul>
      {gaps && (
        <div className="card mt-4 p-5">
          <p className="mb-2 text-meta text-muted">Circles show places within {COVER_KM} km of a centre that can help with births, in a straight line.</p>
          {uncovered.map((v) => (
            <p key={v.name} className="border-t border-border py-2.5">
              <span className="font-bold">{v.name}</span>: {[v.noAsha && "no ASHA worker", v.far && `no birth care within ${COVER_KM} km`].filter(Boolean).join(", ")}
            </p>
          ))}
          {!uncovered.length && <p>No gaps.</p>}
        </div>
      )}
      <p className="mt-4 text-label text-muted">
        Every place, hospital and worker here is made up.
        {masked && " Your role sees villages only, so calls are not on the map."}
      </p>
    </Shell>
  );
}
