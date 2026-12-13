"use client";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { bars } from "@/lib/theme";
import type { Level } from "@/lib/types";

/**
 * The land behind the caller's screens. The sky says how serious it is, and the hills move when words are heard.
 * All drawing is here and in globals.css, so the rest of the app stays plain.
 */
export type Sky = "morning" | "golden" | "ember" | "night";
const SKIES: Record<Sky, { sky: string; far: string; near: string; ink: string; light: boolean }> = {
  morning: { sky: "linear-gradient(#BFE0E4, #E6EDDD 62%, #FBE3C4)", far: "#A9CDC6", near: "#174D42", ink: "#12302B", light: false },
  golden: { sky: "linear-gradient(#FBD9A6, #FBC68C 55%, #F6A46F)", far: "#F2B184", near: "#7A2F22", ink: "#4A1E10", light: false },
  ember: { sky: "linear-gradient(#7C1533, #A92A3A 60%, #DB5E45)", far: "#B93243", near: "#4A0F26", ink: "#FFFFFF", light: true },
  night: { sky: "linear-gradient(#0D1B38, #1E3560 55%, #5D7BA6)", far: "#3E5C86", near: "#122443", ink: "#FFFFFF", light: true },
};
export const skyOf = (level: Level | null | undefined): Sky => (level === "RED" ? "ember" : level === "GREEN" ? "morning" : "golden");
export const groundOf = (sky: Sky) => SKIES[sky].near;

const mix = (a: string, b: string, t: number) =>
  `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)).join(" ")})`;

const W = 464;
const H = 200;
/** base: height of the line. seed: its shape. loud: how much this one follows the voice. */
const RIDGES = [
  { base: 46, amp: 24, seed: 1.2, loud: 46 },
  { base: 78, amp: 22, seed: 3.1, loud: 60 },
  { base: 112, amp: 18, seed: 5, loud: 52 },
  { base: 146, amp: 14, seed: 0.6, loud: 30 },
  { base: 182, amp: 9, seed: 2.2, loud: 0 },
];
function line(r: (typeof RIDGES)[number], voice: number, t: number): string {
  let d = "";
  for (let x = -6; x <= W + 6; x += 6) {
    let y = r.base + r.amp * (Math.sin(x / 97 + r.seed) * 0.55 + Math.sin(x / 53 + r.seed * 2.1) * 0.28 + Math.sin(x / 31 + r.seed * 3.7) * 0.12);
    if (voice && r.loud) {
      const middle = Math.exp(-(((x - W / 2) / 150) ** 2));
      y -= voice * r.loud * middle * (0.6 + 0.4 * Math.sin(x / 37 + r.seed + t)) * Math.abs(Math.sin(x / 15.5 + r.seed * 1.3 + t * 0.7)) ** 1.6;
    }
    d += `${d ? "L" : "M"}${x} ${y.toFixed(1)}`;
  }
  return `${d}L${W + 6} ${H + 2}L-6 ${H + 2}Z`;
}
const STILL = RIDGES.map((r) => line(r, 0, 0));

/** heard: changes whenever new words are recognised, and the hills answer. Nothing moves while the microphone is off. */
function Hills({ sky, height, listening, heard }: { sky: Sky; height: number; listening: boolean; heard: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const power = useRef(0);
  useEffect(() => {
    if (heard) power.current = 1;
  }, [heard]);
  useEffect(() => {
    const paths = svg.current?.querySelectorAll("path");
    if (!paths || !listening || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let id = 0;
    let shown = 0;
    let last = 0;
    const draw = (now: number) => {
      id = requestAnimationFrame(draw);
      if (now - last < 32) return; // 30 times a second is smooth enough, and kinder to a small phone
      const passed = Math.min(100, now - last);
      last = now;
      power.current *= Math.exp(-passed / 1100);
      shown += (Math.max(0.14, power.current) - shown) * 0.14;
      RIDGES.forEach((r, i) => paths[i].setAttribute("d", line(r, shown, now / 260)));
    };
    id = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(id);
      STILL.forEach((d, i) => paths[i].setAttribute("d", d));
    };
  }, [listening]);
  const { far, near } = SKIES[sky];
  return (
    <svg ref={svg} aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="relative block w-full" style={{ height }}>
      {STILL.map((d, i) => (
        <path key={i} d={d} style={{ fill: mix(far, near, i / (STILL.length - 1)), transition: "fill 900ms" }} />
      ))}
    </svg>
  );
}

const FRONDS = [[-34, 4, -20], [-27, -17, -22], [-8, -27, -16], [14, -25, -16], [30, -12, -20], [34, 8, -18]];
function Palm({ x, y, s, fill }: { x: number; y: number; s: number; fill: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill={fill}>
      <path d="M-2.5 4Q6 -50 12 -98L15 -98Q12 -48 4 4Z" />
      <g transform="translate(13 -98)">
        {FRONDS.map(([dx, dy, b]) => (
          <path key={dx} d={`M0 0Q${dx * 0.5} ${dy * 0.5 + b * 0.7} ${dx} ${dy + 8}Q${dx * 0.45} ${dy * 0.5 + b * 0.1} 0 0Z`} />
        ))}
      </g>
    </g>
  );
}
function House({ x, y, s, wall, roof, door }: { x: number; y: number; s: number; wall: string; roof: string; door: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-30 4V-24H30V4Z" fill={wall} />
      <path d="M-44 -20Q-24 -50 -16 -56H16Q24 -50 44 -20Q0 -28 -44 -20Z" fill={roof} />
      <path d="M-8 4V-15H8V4Z" fill={door} />
    </g>
  );
}

const STARS = Array.from({ length: 46 }, (_, i) => ({ x: (i * 61.8) % 100, y: (i * 37.7) % 92, r: 1 + ((i * 7) % 3) * 0.5, o: 0.25 + ((i * 13) % 5) * 0.1 }));

/**
 * sky: what stands above the hills. children: what stands on the ground below them.
 * village: palms and a house, for the first screen.
 */
export function Landscape({
  sky,
  above,
  children,
  height = 150,
  listening = false,
  heard = "",
  sun = true,
  village = false,
}: {
  sky: Sky;
  above: ReactNode;
  children: ReactNode;
  height?: number;
  listening?: boolean;
  heard?: string;
  sun?: boolean;
  village?: boolean;
}) {
  const now = SKIES[sky];
  useEffect(() => bars(now.light, true), [now.light]);
  return (
    <div className="day relative flex min-h-dvh flex-col overflow-hidden" style={{ background: now.near, transition: "background-color 900ms" }}>
      <div className="relative flex flex-col" style={{ color: now.ink }}>
        {(Object.keys(SKIES) as Sky[]).map((s) => (
          <div key={s} aria-hidden className="absolute inset-x-0 bottom-0.5 top-0 transition-opacity duration-[900ms]" style={{ background: SKIES[s].sky, opacity: s === sky ? 1 : 0 }} />
        ))}
        {sky === "night" &&
          STARS.map((s, i) => <span key={i} aria-hidden className="absolute rounded-full bg-white" style={{ left: `${s.x}%`, top: `${s.y * 0.7}%`, width: s.r, height: s.r, opacity: s.o }} />)}
        {sun && sky !== "night" && (
          <span
            aria-hidden
            className="absolute h-[92px] w-[92px] rounded-full"
            style={{ left: "66%", bottom: height - (village ? 62 : 72), background: sky === "ember" ? "#FFD9B8" : "#FFF3D8" }}
          />
        )}
        <div className="pt-safe relative">{above}</div>
        <div className="relative">
          <Hills sky={sky} height={height} listening={listening} heard={heard} />
          {village && (
            <svg aria-hidden viewBox="0 0 464 200" preserveAspectRatio="xMidYMax meet" className="absolute inset-x-0 bottom-0 w-full">
              <Palm x={48} y={118} s={0.62} fill="#4b8378" />
              <Palm x={78} y={122} s={0.48} fill="#4b8378" />
              <House x={404} y={158} s={0.62} wall="#2f6c5f" roof="#1f584c" door="#1f584c" />
            </svg>
          )}
        </div>
      </div>
      <div className="relative -mt-0.5 flex flex-1 flex-col" style={{ background: now.near, transition: "background-color 900ms" }}>{children}</div>
    </div>
  );
}

const ROAD = "M330 6C250 26 112 34 122 74C134 118 376 112 376 164C376 214 226 210 158 262";
/** The road home at night. part: how much of the way help has come, 0 to 1. */
export function Road({ part }: { part: number }) {
  const path = useRef<SVGPathElement>(null);
  const light = useRef<SVGGElement>(null);
  useEffect(() => {
    const p = path.current;
    if (!p || !light.current) return;
    const { x, y } = p.getPointAtLength(p.getTotalLength() * Math.min(1, Math.max(0.02, part)) * 0.94);
    light.current.style.transform = `translate(${x}px, ${y}px)`;
  }, [part]);
  const rest = useMemo(() => ({ strokeDasharray: `0 ${part} 1`, strokeDashoffset: 0 }), [part]);
  return (
    <svg viewBox="0 0 464 296" className="block w-full overflow-visible" role="img" aria-label={part ? "Help is a light on the road to your home" : "The road to your home"}>
      <defs>
        <radialGradient id="lamp">
          <stop offset="0" stopColor="#FFD27A" stopOpacity=".8" />
          <stop offset="1" stopColor="#FFD27A" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path ref={path} d={ROAD} fill="none" stroke="#5E7CA8" strokeWidth="9" strokeLinecap="round" opacity=".5" />
      <path d={ROAD} pathLength={1} fill="none" stroke="#FFD27A" strokeWidth="3" opacity=".7" style={rest} />
      <Palm x={62} y={276} s={0.95} fill="#0A1730" />
      <circle cx="140" cy="264" r="62" fill="url(#lamp)" />
      <House x={138} y={280} s={1.05} wall="#0B1932" roof="#081226" door="#FFD27A" />
      <g ref={light} style={{ transition: "transform 1.2s", opacity: part ? 1 : 0 }}>
        <circle r="54" fill="url(#lamp)" />
        <circle r="11" fill="#FFF3D6" />
      </g>
    </svg>
  );
}

const EDGE = RIDGES.slice(0, 4).map((r) => line(r, 0, 0));
/** The same land, small and pale, behind the heading of every other page. Its colours follow the day or night theme. */
export function Horizon() {
  return (
    <div aria-hidden className="no-print horizon pointer-events-none absolute inset-x-0 top-0 -z-[1] overflow-hidden">
      <span className="horizon-sun" />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 block h-[150px] w-full">
        {EDGE.map((d, i) => (
          <path key={i} d={d} style={{ fill: `rgb(var(--hill-${i + 1}))` }} />
        ))}
      </svg>
    </div>
  );
}
