"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookHeart, ChartNoAxesColumn, CircleUserRound, ListTodo, Lock, Map, Menu, Phone, PhoneIncoming, ShieldCheck, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { titleOf } from "@/lib/accounts";
import type { Role, User } from "@/lib/types";
import { Switcher } from "./Switcher";
import { WebRinger, useKeepDuty } from "./Duty";
import { SyncNote } from "./Team";
import { Empty, ICON } from "./ui";

type Tab = [href: string, label: string, icon: LucideIcon];
const CALL: Tab = ["/demo/", "Call", Phone];
const AID: Tab = ["/aid/", "First aid", BookHeart];
const CALLS: Tab = ["/dispatch/", "Calls", PhoneIncoming];
const MAP: Tab = ["/map/", "Map", Map];
const LEARN: Tab = ["/admin/", "Learning", ChartNoAxesColumn];
const PRIVACY: Tab = ["/security/", "Privacy", ShieldCheck];
const ME: Tab = ["/profile/", "Profile", CircleUserRound];
const TABS: Record<Role, Tab[]> = {
  caller: [CALL, AID, ME],
  dispatcher: [CALLS, MAP, CALL, ME],
  asha: [["/asha/", "Tasks", ListTodo], MAP, AID, ME],
  admin: [LEARN, CALLS, MAP, ME],
  auditor: [PRIVACY, LEARN, MAP, ME],
};

/**
 * session: the result of useSession(). permission: who may see the page.
 * title and note: the heading of the page and the line below it. Without a note, it says who is using the app.
 * bare: hides the tabs, for screens with their own bar at the bottom.
 */
export function Shell({
  children,
  session,
  permission,
  bare = false,
  title,
  note,
  left,
  right,
}: {
  children: ReactNode;
  session: { ready: boolean; user: User | null };
  permission?: string;
  bare?: boolean;
  title: string;
  note?: string;
  left?: ReactNode;
  right?: ReactNode;
}) {
  const path = usePathname() || "";
  const { ready, user } = session;
  const [switching, setSwitching] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const allowed = !permission || (user?.permissions.includes(permission) ?? false);
  useKeepDuty(user?.role);
  const tabs = user ? TABS[user.role] : [];

  useEffect(() => {
    if (ready && !user && permission) window.location.replace("/");
  }, [ready, user, permission]);

  return (
    <div data-role={user?.role || "caller"} className="min-h-dvh lg:pl-56">
      <div className="no-print pt-safe fixed inset-x-0 top-0 z-20 bg-bg" aria-hidden />
      <header className="no-print pt-safe mx-auto max-w-[1120px] px-5">
        <div className="flex min-h-[48px] items-center gap-2 pt-4">
          {left}
          <div className="ml-auto flex items-center gap-2">
            {right}
            {user ? (
              <button type="button" onClick={() => setSwitching(true)} aria-label={`Menu: switch role. Now ${titleOf(user.role)}`} className="btn btn-icon knob">
                <Menu {...ICON} size={22} />
              </button>
            ) : (
              <Link href="/" className="btn btn-sm">
                Start
              </Link>
            )}
          </div>
        </div>
        <p className="eyebrow mt-3">Voice emergency help</p>
        <h1 className="mt-1 break-words text-display">{title}</h1>
        {(note || user) && <p className="mt-1 truncate text-muted">{note || (user && `${titleOf(user.role)}: ${user.name}`)}</p>}
      </header>

      <main className={`mx-auto max-w-[1120px] px-5 pt-6 ${bare ? "pb-44" : "pb-36 lg:pb-10"}`}>
        <SyncNote />
        <WebRinger />
        {!permission || (ready && allowed) ? (
          children
        ) : ready && user ? (
          <div className="card">
            <Empty icon={Lock}>This page is not part of the {titleOf(user.role)} role.</Empty>
            <div className="flex justify-center pb-8">
              <button type="button" className="btn btn-primary" onClick={() => setSwitching(true)}>
                Switch role
              </button>
            </div>
          </div>
        ) : null}
      </main>

      {!!tabs.length && (
        <nav
          aria-label="Main"
          className={`no-print dock-strip lg:inset-y-0 lg:left-0 lg:right-auto lg:w-56 lg:border-r lg:border-border lg:p-4 ${bare ? "hidden lg:block" : ""}`}
        >
          <p className="mb-6 hidden px-3 pt-3 text-title font-extrabold text-accent lg:block">JeevanVaani</p>
          <ul className="dock mx-auto flex max-w-[420px] items-center justify-between px-4 py-[9px] lg:flex-col lg:items-stretch lg:gap-1 lg:rounded-card lg:p-2">
            {tabs.map(([href, label, Icon]) => {
              const here = path.startsWith(href.slice(0, -1)) || (href === "/dispatch/" && path.startsWith("/console"));
              const profile = href === "/profile/";
              return (
                <li key={href} className="flex-none">
                  <Link
                    href={href}
                    aria-label={label}
                    title={label}
                    aria-current={here ? "page" : undefined}
                    className={`flex h-[52px] w-[52px] select-none items-center justify-center rounded-full border transition lg:h-12 lg:w-full lg:justify-start lg:gap-3 lg:px-4 ${here ? "knob text-text" : "border-transparent text-muted"}`}
                    // Holding Profile opens the role switcher, as people know it from other apps.
                    {...(profile && {
                      onPointerDown: () => {
                        held.current = false;
                        press.current = setTimeout(() => {
                          held.current = true;
                          setSwitching(true);
                        }, 450);
                      },
                      onPointerUp: () => clearTimeout(press.current),
                      onPointerLeave: () => clearTimeout(press.current),
                      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
                      onClick: (e: React.MouseEvent) => held.current && e.preventDefault(),
                    })}
                  >
                    <Icon {...ICON} size={23} />
                    <span className="hidden font-bold lg:block">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      <Switcher open={switching} onClose={() => setSwitching(false)} user={user} />
    </div>
  );
}
