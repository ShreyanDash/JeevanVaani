"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FamilyInput, NO_FAMILY, finished } from "@/components/Family";
import { RoleList } from "@/components/Switcher";
import { NO_TEAM, TeamInput, enterTeam } from "@/components/Team";
import { ErrorLine } from "@/components/ui";
import { HOME, saveUser } from "@/lib/accounts";
import { allowFamily, saveFamily } from "@/lib/family";
import { useAction, useSession } from "@/lib/hooks";
import { linkedCode } from "@/lib/team";
import type { Role } from "@/lib/types";

export default function Start() {
  const { ready, user } = useSession();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [choice, setChoice] = useState(NO_TEAM);
  const [close, setClose] = useState(NO_FAMILY);
  const [problem, setProblem] = useState<string | null>(null);
  const action = useAction();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const code = linkedCode();
    if (user) window.location.replace(code ? `/profile/#team=${code}` : HOME[user.role]);
    else if (code) setChoice({ code, made: false });
  }, [user]);
  if (!ready || user) return null;

  const start = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setProblem("Type your name first.");
      box.current?.focus();
    } else if (!role) setProblem("Choose your role.");
    else
      void action.run(async () => {
        const people = finished(close); // first, so a wrong number stops here
        await enterTeam(choice);
        saveUser(name, role);
        if (people.length) {
          saveFamily(people);
          await allowFamily();
        }
        window.location.assign(HOME[role]);
      });
  };

  return (
    <form onSubmit={start} data-role={role || "caller"} className="pt-safe mx-auto min-h-dvh max-w-[480px] px-5">
      <div className="pt-safe fixed inset-x-0 top-0 z-10 bg-bg" aria-hidden />
      <div className="pb-8 pt-10">
        {/* Always on black, as it was drawn, also in the light theme. */}
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-[#050505]">
          <img src="/logo.png" alt="" width={44} height={44} />
        </span>
        <p className="eyebrow mt-6">Voice emergency help</p>
        <h1 className="mt-1 text-display">JeevanVaani</h1>
        <p className="mt-1 text-muted">Type your name and choose a role to start.</p>
      </div>
      <label className="mb-2 block text-lg font-extrabold" htmlFor="name">
        Your name
      </label>
      <input
        id="name"
        ref={box}
        className="input"
        placeholder="Type your name"
        autoComplete="given-name"
        enterKeyHint="done"
        maxLength={40}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setProblem(null);
        }}
      />
      <h2 className="mb-3 mt-6 text-lg">Your role</h2>
      <RoleList
        cards
        current={role}
        onPick={(r) => {
          setRole(r);
          setProblem(null);
        }}
      />
      <h2 className="mb-1 mt-6 text-lg">
        Close family or friends <span className="text-meta font-normal text-muted">(optional)</span>
      </h2>
      <p className="mb-2 text-meta text-muted">They get an SMS with your problem and place when you ask for help. Tell them first.</p>
      <FamilyInput
        value={close}
        onChange={(d) => {
          setClose(d);
          action.clear();
        }}
      />
      <label className="mb-1 mt-6 block text-lg font-extrabold" htmlFor="team">
        Team code <span className="text-meta font-normal text-muted">(optional)</span>
      </label>
      <p className="mb-2 text-meta text-muted">Phones with the same code share calls.</p>
      <TeamInput
        value={choice}
        onChange={(c) => {
          setChoice(c);
          action.clear();
        }}
      />
      <p className="pb-5 pt-5 text-center text-label text-muted">This is a demo with made-up data. In a real emergency dial 112.</p>
      <div className="pb-safe sticky bottom-0 z-20 -mx-5 bg-bg">
        <div className="px-5 py-3">
          <ErrorLine>{problem || action.error}</ErrorLine>
          <button className="btn btn-primary w-full" disabled={action.busy}>
            {action.busy ? "Connecting" : "Start"}
          </button>
        </div>
      </div>
    </form>
  );
}
