"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeftRight, ChevronRight, Info, ShieldCheck, Trash2 } from "lucide-react";
import { LangPicker } from "@/components/LangPicker";
import { DutyCard } from "@/components/Duty";
import { FamilyRow } from "@/components/Family";
import { Shell } from "@/components/Shell";
import { Switcher } from "@/components/Switcher";
import { TeamCard } from "@/components/Team";
import { ThemePicker } from "@/components/ThemePicker";
import { Avatar, Card, ErrorLine, ICON, Sheet } from "@/components/ui";
import { KEY as USER, saveUser, titleOf } from "@/lib/accounts";
import { stopDuty } from "@/lib/duty";
import { FAMILY_KEY, TOLD_KEY } from "@/lib/family";
import { SAFETY } from "@/lib/format";
import { useAction, useSession } from "@/lib/hooks";
import { useLang } from "@/lib/prefs";
import { team } from "@/lib/team";

function Row({ icon, title, detail, href, onClick }: { icon: ReactNode; title: string; detail: string; href?: string; onClick?: () => void }) {
  const inside = (
    <>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl tile">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-extrabold">{title}</span>
        <span className="block truncate text-meta text-muted">{detail}</span>
      </span>
      <ChevronRight {...ICON} className="text-border-strong" />
    </>
  );
  const style = "flex w-full items-center gap-4 rounded-2xl py-2.5 text-left";
  return href ? (
    <Link href={href} className={style}>
      {inside}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={style}>
      {inside}
    </button>
  );
}

export default function Profile() {
  const session = useSession();
  const { user } = session;
  const [lang, setLang] = useLang();
  const [sheet, setSheet] = useState<null | "switch" | "delete">(null);
  const [name, setName] = useState("");
  useEffect(() => setName(user?.name || ""), [user]);

  const action = useAction();
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => setCode(team()), []);

  const wipeAll = (everyone: boolean) =>
    void action.run(async () => {
      const { emptyTeam, leaveTeam } = await import("@/lib/local/sync");
      if (everyone) await emptyTeam();
      leaveTeam();
      await stopDuty();
      window.localStorage.removeItem(USER);
      window.localStorage.removeItem(FAMILY_KEY);
      window.localStorage.removeItem(TOLD_KEY);
      window.location.replace("/");
    });

  return (
    <Shell session={session} permission="security.view" title="Profile">
      {user && (
        <div className="mx-auto flex max-w-[560px] flex-col gap-4">
          <div className="card flex flex-col items-center p-6 text-center">
            <Avatar role={user.role} size={88} />
            <h2 className="mt-3 max-w-full truncate text-title">{user.name}</h2>
            <p className="text-muted">{titleOf(user.role)}</p>
            <button type="button" className="btn btn-primary mt-5 w-full max-w-[280px]" onClick={() => setSheet("switch")}>
              <ArrowLeftRight {...ICON} /> Switch role
            </button>
            <p className="mt-2 text-label text-muted">Tip: the menu button at the top does this from any page.</p>
          </div>
          <Card title="Your name">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                saveUser(name, user.role);
                window.location.reload();
              }}
            >
              <input className="input" aria-label="Your name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-primary" disabled={!name.trim() || name.trim() === user.name}>
                Save
              </button>
            </form>
          </Card>
          <FamilyRow name={user.name} lang={lang} />
          <TeamCard />
          <DutyCard role={user.role} />
          <Card title="Theme">
            <ThemePicker />
          </Card>
          <Card title="Language">
            <LangPicker value={lang} onChange={setLang} />
          </Card>
          <Card>
            <Row icon={<ShieldCheck {...ICON} />} title="Privacy" detail="What is kept, and what is not" href="/security/" />
            <Row icon={<Info {...ICON} />} title="About" detail="How it works, and test results" href="/proof/" />
            <Row icon={<Trash2 {...ICON} />} title="Delete everything" detail={code ? "Leave the team, or delete its calls" : "All calls, corrections and your name"} onClick={() => setSheet("delete")} />
          </Card>
          <p className="px-4 text-center text-label text-muted">{SAFETY}</p>
        </div>
      )}
      <Switcher open={sheet === "switch"} onClose={() => setSheet(null)} user={user} />
      <Sheet open={sheet === "delete"} onClose={() => setSheet(null)} title="Delete everything?">
        <p className="text-muted">{code
            ? "Leaving removes the calls, your name and your close family from this phone, and the team keeps them. Deleting for everyone removes all calls from every phone in the team. It cannot be undone."
            : "This removes all calls, corrections, learned versions, your name and your close family from this device. It cannot be undone."}</p>
        <div className="mt-5 flex flex-col gap-2">
          <ErrorLine>{action.error}</ErrorLine>
          {code && (
            <button type="button" className="btn btn-primary" disabled={action.busy} onClick={() => wipeAll(false)}>
              Leave the team
            </button>
          )}
          <button type="button" className="btn btn-danger" disabled={action.busy} onClick={() => wipeAll(!!code)}>
            {code ? "Delete for everyone" : "Yes, delete everything"}
          </button>
          <button type="button" data-focus className="btn" onClick={() => setSheet(null)}>
            Keep it
          </button>
        </div>
      </Sheet>
    </Shell>
  );
}
