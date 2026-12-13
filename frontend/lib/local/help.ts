import type { Asha, Ambulance, Facility, Recommendation, Resources } from "../types";
import data from "./data/resources.json";
import { round } from "./text";
import type { Data, Incident } from "./store";

/** Made-up hospitals, workers and ambulances, and who is nearest. Same method as backend/app/resources.py. */
export const FACILITIES = data.facilities as Facility[];
export const AMBULANCES = data.ambulances as Ambulance[];
export const ASHAS: Asha[] = data.ashas.map(({ id, name, lat, lng, coverage }) => ({ id, name, lat, lng, coverage }));
const DEMO_AREA_KM = 100;
export const villageAt = (name: string | null) => data.villages.find((v) => v.name === name);

function km(a: { lat: number; lng: number }, lat: number, lng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(lat)) * Math.sin(r(lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
/** A guess: the road is 1.4 times the straight line, at 35 km/h, with 3 minutes to leave. */
const minutes = (distance: number) => round(3 + ((distance * 1.4) / 35) * 60);

export const busy = (db: Data, except?: string) =>
  new Set(db.incidents.filter((i) => i.ambulance_id && i.status !== "closed" && i.id !== except).map((i) => i.ambulance_id));

export function resources(db: Data): Resources {
  const taken = busy(db);
  return {
    center: data.center,
    villages: data.villages,
    facilities: FACILITIES,
    ashas: ASHAS,
    ambulances: AMBULANCES.map((a) => ({ ...a, available: !taken.has(a.id) })),
  };
}

export function recommend(db: Data, inc: Incident): Recommendation {
  const needs = (data.required_capabilities as Record<string, string[]>)[inc.extraction?.emergency_type || ""] || [];
  let { lat, lng } = inc;
  // The helpers are made up and live around a few villages. From a real place far away, count from the village instead.
  const village = villageAt(inc.village);
  if (village && lat !== null && lng !== null && km(village, lat, lng) > DEMO_AREA_KM) ({ lat, lng } = village);
  if (lat === null || lng === null)
    return { ready: false, reason: "No location yet. Ask for the village, or set it by hand.", needs, facilities: [], ashas: [], ambulances: [], recommended: {} };
  const facilities = FACILITIES.map((f) => {
    const d = km(f, lat, lng);
    const missing = needs.filter((n) => !f.capabilities.includes(n));
    return { ...f, distance_km: round(d, 1), eta_min: minutes(d), missing, suitable: !missing.length };
  }).sort((a, b) => Number(b.suitable) - Number(a.suitable) || a.missing.length - b.missing.length || a.distance_km - b.distance_km);
  const ashas = ASHAS.map((a) => ({ ...a, covers: !!inc.village && a.coverage.includes(inc.village), distance_km: round(km(a, lat, lng), 1) })).sort(
    (a, b) => Number(b.covers) - Number(a.covers) || a.distance_km - b.distance_km,
  );
  const taken = busy(db, inc.id);
  const ambulances = AMBULANCES.map((a) => {
    const d = km(a, lat, lng);
    return { ...a, available: !taken.has(a.id), distance_km: round(d, 1), eta_min: minutes(d) };
  }).sort((a, b) => Number(b.available) - Number(a.available) || a.distance_km - b.distance_km);
  const pick = inc.level === "RED" && ambulances[0].available ? ambulances[0].id : null;
  return { ready: true, needs, facilities, ashas, ambulances, recommended: { facility_id: facilities[0].id, asha_id: ashas[0].id, ambulance_id: pick } };
}
