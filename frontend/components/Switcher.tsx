"use client";
import { Check } from "lucide-react";
import { ACCOUNTS, HOME, saveUser } from "@/lib/accounts";
import type { Role, User } from "@/lib/types";
import { Avatar, ICON, Sheet } from "./ui";

/** The five roles as big buttons. Used on the first screen and in the switch sheet. */
export function RoleList({ current, onPick, cards = false }: { current?: Role | null; onPick: (role: Role) => void; cards?: boolean }) {
  return (
    <div className={`flex flex-col ${cards ? "gap-3" : "gap-1"}`}>
      {ACCOUNTS.map(({ role, title, detail }) => {
        const on = current === role;
        return (
          <button
            key={role}
            type="button"
            data-role={role}
            aria-pressed={on}
            onClick={() => onPick(role)}
            className={`flex w-full items-center gap-4 text-left transition active:scale-[.98] ${cards ? `card p-4 ${on ? "!border-accent" : ""}` : "rounded-[20px] px-2 py-2.5 hover:bg-raised"}`}
          >
            <Avatar role={role} size={cards ? 52 : 48} />
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">{title}</span>
              <span className="block text-meta text-muted">{detail}</span>
            </span>
            {on && (
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-on-accent">
                <Check {...ICON} size={16} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Switcher({ open, onClose, user }: { open: boolean; onClose: () => void; user: User | null }) {
  const pick = (role: Role) => {
    if (!user) return;
    saveUser(user.name, role);
    window.location.assign(HOME[role]);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Switch role">
      <RoleList current={user?.role} onPick={pick} />
    </Sheet>
  );
}
