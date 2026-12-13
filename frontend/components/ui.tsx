"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown, CircleHelp, ClipboardCheck, Headset, HeartHandshake, Phone, ShieldCheck, Siren, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { Level, Role } from "@/lib/types";

export const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const;

type Key = Level | "NONE";
const LEVEL: Record<Key, { solid: string; soft: string; text: string; icon: LucideIcon; says: string }> = {
  RED: { solid: "bg-red text-white", soft: "tint-red", text: "text-red-ink", icon: Siren, says: "Needs help now" },
  AMBER: { solid: "bg-amber text-ink", soft: "tint-amber", text: "text-amber-ink", icon: TriangleAlert, says: "Needs attention" },
  GREEN: { solid: "bg-green text-white", soft: "tint-green", text: "text-green-ink", icon: ShieldCheck, says: "Not urgent" },
  NONE: { solid: "bg-border-strong text-text", soft: "tint-none", text: "text-muted", icon: CircleHelp, says: "Listening" },
};
export const look = (level: Level | null | undefined) => LEVEL[level || "NONE"];

/** Severity is never colour alone: the word is always there. */
export function LevelTag({ level }: { level: Level | null | undefined }) {
  return <span className={`inline-flex items-center rounded-full px-3 py-0.5 text-label font-extrabold ${look(level).solid}`}>{level || "LISTENING"}</span>;
}

export function LevelIcon({ level, className = "h-12 w-12" }: { level: Level | null | undefined; className?: string }) {
  const l = look(level);
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-2xl ${l.soft} ${l.text} ${className}`}>
      <l.icon {...ICON} size={24} />
    </span>
  );
}

const FACE: Record<Role, LucideIcon> = { caller: Phone, dispatcher: Headset, asha: HeartHandshake, admin: ClipboardCheck, auditor: ShieldCheck };
export function Avatar({ role, size = 44 }: { role: Role; size?: number }) {
  const Icon = FACE[role];
  return (
    <span data-role={role} className="flex shrink-0 items-center justify-center rounded-[34%] tile" style={{ width: size, height: size }}>
      <Icon aria-hidden size={size * 0.5} strokeWidth={2.25} />
    </span>
  );
}

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-5 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

/** Detail that most people do not need stays folded. */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="card group min-w-0">
      <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 rounded-card px-5 font-extrabold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown {...ICON} className="shrink-0 text-muted transition group-open:rotate-180" />
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

export function Facts({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl>
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-b border-border py-2.5 last:border-b-0">
          <dt className="shrink-0 text-muted">{k}</dt>
          <dd className="min-w-0 break-words text-right font-bold">{v || <span className="font-normal text-muted">Not known yet</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Slides up on a phone, opens in the middle on a wide screen. The dialog element handles focus and Escape. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      el.querySelector<HTMLElement>("[data-focus]")?.focus();
    } else if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={() => open && onClose()} // Escape or the back button; ignore it when we closed the sheet ourselves
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // a press outside the content lands on the dialog itself
      }}
    >
      {open && (
        <div className="p-5">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-border-strong sm:hidden" aria-hidden />
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-title">{title}</h2>
            <button type="button" className="btn btn-icon knob" aria-label="Close" onClick={onClose}>
              <X {...ICON} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="my-2 rounded-2xl bg-red-soft px-4 py-3 text-meta font-bold text-red-ink">
      {children}
    </p>
  );
}

export function Empty({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-muted">
      {Icon && (
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl tile">
          <Icon aria-hidden size={28} />
        </span>
      )}
      <p className="max-w-[32ch]">{children}</p>
    </div>
  );
}

export function Toast({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-28 z-40 flex justify-center">
      {children && <p className="line-in card px-5 py-3 text-center text-meta font-bold text-text shadow-lift">{children}</p>}
    </div>
  );
}
