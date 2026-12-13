"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, ChevronRight, MapPin, PhoneIncoming, Plus, Search } from "lucide-react";
import Link from "next/link";
import { DutyCard } from "@/components/Duty";
import { Shell } from "@/components/Shell";
import { Empty, ErrorLine, ICON, LevelIcon, LevelTag, Sheet, look } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, clock, sentence, words } from "@/lib/format";
import { useAction, useApi, useLive, useSession } from "@/lib/hooks";
import type { DemoScript, Level, Summary } from "@/lib/types";

interface Note {
  id: number;
  incident_id: string;
  to_name: string;
  channel: string;
  status: string;
  message: string;
  ts: string;
}

const RANK: Record<string, number> = { RED: 3, AMBER: 2, GREEN: 1 };
const rank = (i: Summary) => (i.level ? RANK[i.level] : 0);
const LEVELS: Level[] = ["RED", "AMBER", "GREEN"];

export default function Dispatch() {
  const session = useSession();
  const on = !!session.user;
  const incidents = useApi<Summary[]>(on ? "/incidents" : null, 10000);
  const notes = useApi<Note[]>(on ? "/notifications" : null, 15000);
  const demo = useApi<{ scripts: DemoScript[] }>("/demo/scripts");
  const [level, setLevel] = useState<"ALL" | Level>("ALL");
  const [sheet, setSheet] = useState<null | "alerts" | "sample">(null);
  const [closed, setClosed] = useState(false);
  const [search, setSearch] = useState("");
  const [now, setNow] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const action = useAction();
  useLive(() => void Promise.all([notes.reload(), incidents.reload()]));

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    const key = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== box.current) {
        e.preventDefault();
        box.current?.focus();
      } else if (e.key === "Escape" && document.activeElement === box.current) {
        setSearch("");
        box.current?.blur();
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      clearInterval(id);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (incidents.data || [])
      .filter((i) => (closed || i.status !== "closed") && (level === "ALL" || i.level === level))
      .filter((i) => !q || [i.id, i.village, i.landmark, i.label, i.primary_rule, i.status].join(" ").toLowerCase().includes(q))
      .sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed") || rank(b) - rank(a) || b.id.localeCompare(a.id));
  }, [incidents.data, level, closed, search]);

  const simulate = (s: DemoScript) =>
    void action.run(async () => {
      setSheet(null);
      const { id } = await api<{ id: string }>("/calls/start", { language: s.language, channel: "simulator" });
      await api(`/calls/${id}/consent`, { agreed: true });
      await api(`/calls/${id}/replay`, { script_id: s.id });
    });

  const count = (l: Level) => (incidents.data || []).filter((i) => i.status !== "closed" && i.level === l).length;

  return (
    <Shell
      session={session}
      permission="incident.assign"
      title="Calls"
      right={
        <button type="button" className="btn btn-icon knob" aria-label="Alerts" onClick={() => setSheet("alerts")}>
          <Bell {...ICON} />
        </button>
      }
    >
      <div className="grid grid-cols-3 gap-3" role="group" aria-label="Show one level">
        {LEVELS.map((l) => {
          const L = look(l);
          return (
            <button
              key={l}
              type="button"
              aria-pressed={level === l}
              onClick={() => setLevel(level === l ? "ALL" : l)}
              className={`rounded-card p-4 text-left transition active:scale-95 ${level === l ? L.solid : `${L.soft} ${L.text}`}`}
            >
              <L.icon aria-hidden size={24} />
              <span className="mt-2 block text-display font-extrabold">{count(l)}</span>
              <span className="block text-label font-extrabold">{l}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        <DutyCard role={session.user?.role} />
      </div>

      <div className="my-4 flex gap-2">
        <label className="relative flex-1">
          <Search {...ICON} className="pointer-events-none absolute left-4 top-4 text-muted" />
          <input ref={box} className="input pl-12" placeholder="Search" aria-label="Search calls" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <button type="button" className="chip min-h-[48px]" aria-pressed={closed} onClick={() => setClosed(!closed)}>
          Closed
        </button>
      </div>
      <ErrorLine>{incidents.error || action.error}</ErrorLine>

      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((i) => (
          <Link
            key={i.id}
            href={`/console/?id=${i.id}`}
            className={`line-in card flex items-center gap-4 p-4 transition active:scale-[.98] ${i.status === "closed" ? "opacity-60" : ""}`}
          >
            <LevelIcon level={i.level} className="h-14 w-14" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-label text-muted">
                <LevelTag level={i.level} /> {now ? `${ago(i.created_at, now)} ago` : ""}
              </span>
              <span className="mt-1 block font-extrabold leading-snug">{sentence(i.label) || "Listening"}</span>
              <span className="mt-0.5 flex items-center gap-1 text-meta text-muted">
                <MapPin aria-hidden size={14} className="shrink-0" />
                <span className="truncate">
                  {i.village || "Place not known"}, {words(i.status)}
                </span>
              </span>
            </span>
            <ChevronRight {...ICON} className="shrink-0 text-border-strong" />
          </Link>
        ))}
      </div>
      {incidents.data && !rows.length && (
        <div className="card">
          <Empty icon={PhoneIncoming}>No calls here right now. Try a sample call to see one arrive.</Empty>
        </div>
      )}
      <div className="mt-5 flex justify-center">
        <button type="button" className="btn btn-primary" disabled={action.busy} onClick={() => setSheet("sample")}>
          <Plus {...ICON} /> Try a sample call
        </button>
      </div>

      <Sheet open={sheet === "sample"} onClose={() => setSheet(null)} title="Try a sample call">
        <div className="flex flex-col gap-2">
          {demo.data?.scripts.map((s) => (
            <button key={s.id} type="button" className="btn justify-start rounded-2xl py-2 text-left" onClick={() => simulate(s)}>
              {s.title}
            </button>
          ))}
        </div>
        <ErrorLine>{demo.error}</ErrorLine>
      </Sheet>
      <Sheet open={sheet === "alerts"} onClose={() => setSheet(null)} title="Alerts sent">
        {notes.data?.length ? (
          <div className="flex flex-col gap-3">
            {notes.data.map((n) => (
              <div key={n.id} className="rounded-2xl bg-raised p-4 text-meta">
                <div className="flex justify-between gap-2 font-bold">
                  <span>{n.to_name}</span>
                  <span className="text-muted">{clock(n.ts)}</span>
                </div>
                <p className="my-1.5 break-words">{n.message.replace(/https?:\S+/, "")}</p>
                <div className="flex justify-between gap-2 text-muted">
                  <span>Shown in the app, no SMS</span>
                  <Link className="font-bold text-accent" href={`/incidents/?id=${n.incident_id}`}>
                    Open
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty icon={Bell}>No alerts yet. They show here for urgent calls, and when you send an ASHA worker.</Empty>
        )}
      </Sheet>
    </Shell>
  );
}
