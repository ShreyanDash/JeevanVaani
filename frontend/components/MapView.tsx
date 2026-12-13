"use client";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import type { Level } from "@/lib/types";

export interface Pin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: "incident" | "facility" | "asha" | "ambulance" | "village";
  level?: Level | null;
  href?: string;
}

const COLOUR: Record<string, string> = { RED: "#D92D3A", AMBER: "#F5A623", GREEN: "#1E9E5A" };
const PLACE = { facility: ["H", "#2563EB"], asha: ["A", "#0A7A7A"], ambulance: ["V", "#6545E2"] } as const;

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function icon(p: Pin): string {
  const round = "box-sizing:border-box;border-radius:50%;border:3px solid #fff;box-shadow:0 2px 8px rgba(23,27,44,.35)";
  if (p.kind === "village") return `<div style="width:8px;height:8px;border-radius:50%;background:#5B6379"></div>`;
  if (p.kind === "incident") return `<div style="${round};width:30px;height:30px;background:${p.level ? COLOUR[p.level] : "#5B6379"}"></div>`;
  const [letter, colour] = PLACE[p.kind];
  return `<div style="${round};width:28px;height:28px;background:${colour};color:#fff;font-weight:800;font-size:13px;line-height:22px;text-align:center">${letter}</div>`;
}

// CARTO's dark tiles need an API key now and are watermarked without one. Set NEXT_PUBLIC_TILE_URL to a keyed URL to use them.
const TILE_URL = process.env.NEXT_PUBLIC_TILE_URL || "";

/** OpenStreetMap tiles. With no internet the pins still show. */
export default function MapView({
  pins,
  center,
  zoom = 12,
  circles = [],
  onPick,
  className = "h-full",
}: {
  pins: Pin[];
  center: { lat: number; lng: number };
  zoom?: number;
  circles?: { lat: number; lng: number; radius: number }[];
  onPick?: (lat: number, lng: number) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [ready, setReady] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    let observer: ResizeObserver | undefined;
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView([center.lat, center.lng], zoom);
      m.attributionControl.setPrefix(false);
      const tiles = L.tileLayer(TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: `&copy; OpenStreetMap contributors${/carto/i.test(TILE_URL) ? " &copy; CARTO" : ""}`,
      });
      tiles.on("tileerror", () => setTilesFailed(true));
      tiles.on("tileload", () => setTilesFailed(false));
      tiles.addTo(m);
      m.on("click", (e) => pick.current?.(e.latlng.lat, e.latlng.lng));
      layer.current = L.layerGroup().addTo(m);
      map.current = m;
      observer = new ResizeObserver(() => m.invalidateSize());
      observer.observe(box.current);
      setReady(true);
    });
    return () => {
      gone = true;
      observer?.disconnect();
      map.current?.remove();
      map.current = null;
    };
    // The map is created once. Later changes of centre are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const key = JSON.stringify([pins, circles]);
  useEffect(() => {
    if (!ready) return;
    void import("leaflet").then(({ default: L }) => {
      const group = layer.current;
      if (!group || !map.current) return;
      group.clearLayers();
      for (const c of circles)
        L.circle([c.lat, c.lng], { radius: c.radius, color: "#2563EB", weight: 2, fillOpacity: 0.1, interactive: false }).addTo(group);
      for (const p of pins) {
        const size = { village: 8, incident: 30, facility: 28, asha: 28, ambulance: 28 }[p.kind];
        const marker = L.marker([p.lat, p.lng], {
          icon: L.divIcon({ className: "", html: icon(p), iconSize: [size, size] }),
          title: p.label,
          alt: p.label,
          keyboard: !!p.href,
          zIndexOffset: p.kind === "incident" ? 1000 : 0,
        });
        marker.bindTooltip(escape(p.label), { direction: "top", offset: [0, -14] });
        const href = p.href;
        if (href) marker.on("click", () => window.location.assign(href));
        marker.addTo(group);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  useEffect(() => {
    map.current?.setView([center.lat, center.lng], map.current.getZoom());
  }, [center.lat, center.lng]);

  return (
    <div className={`relative isolate ${className}`}>
      <div ref={box} className="h-full w-full" />
      {tilesFailed && (
        <p className="absolute left-16 top-3 z-[500] rounded-full bg-surface px-4 py-1.5 text-label font-bold shadow-card">No internet. Places still show.</p>
      )}
    </div>
  );
}
