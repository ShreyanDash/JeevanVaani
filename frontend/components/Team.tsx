"use client";
import { useEffect, useState } from "react";
import { CloudOff, Copy, Users } from "lucide-react";
import { useAction } from "@/lib/hooks";
import { cleanCode, linkedCode, newCode, showCode, team, teamLink, validCode } from "@/lib/team";
import { Card, ErrorLine, ICON } from "./ui";

export interface Choice {
  code: string;
  made: boolean; // made here, so it does not exist on the server yet
}
export const NO_TEAM: Choice = { code: "", made: false };
const sync = () => import("@/lib/local/sync");

/** Joins or makes the chosen team. Nothing typed means this phone works alone. */
export async function enterTeam({ code, made }: Choice): Promise<void> {
  if (!code) return;
  if (!validCode(code)) throw new Error("A team code has 8 letters and numbers");
  const { joinTeam, makeTeam } = await sync();
  await (made ? makeTeam(code) : joinTeam(code));
}

export function TeamInput({ value, onChange }: { value: Choice; onChange: (c: Choice) => void }) {
  return (
    <div className="flex gap-2">
      <input
        id="team"
        className="input min-w-0 flex-1 font-bold uppercase tracking-widest placeholder:font-normal placeholder:normal-case placeholder:tracking-normal"
        aria-label="Team code"
        placeholder="Type a code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        value={showCode(value.code)}
        onChange={(e) => onChange({ code: cleanCode(e.target.value), made: false })}
      />
      <button type="button" className="btn btn-soft shrink-0" onClick={() => onChange({ code: newCode(), made: true })}>
        New code
      </button>
    </div>
  );
}

/** Keeps sharing going on every page, and says so when changes have to wait. */
export function SyncNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!team()) return;
    let stop: (() => void) | undefined;
    let left = false;
    void sync().then((s) => {
      if (left) return;
      s.start();
      stop = s.watch(({ online, problem }) => setNote(problem || (online ? null : "No connection. Changes are saved and sent later.")));
    });
    return () => {
      left = true;
      stop?.();
    };
  }, []);
  if (!note) return null;
  return (
    <p role="status" className="no-print mx-auto mb-3 flex max-w-[640px] items-center gap-3 rounded-2xl bg-amber-soft px-4 py-3 text-meta font-bold text-amber-ink">
      <CloudOff {...ICON} className="shrink-0" /> {note}
    </p>
  );
}

export function TeamCard() {
  const [code, setCode] = useState<string | null>(null);
  const [choice, setChoice] = useState(NO_TEAM);
  const [copied, setCopied] = useState(false);
  const action = useAction();
  useEffect(() => {
    setCode(team());
    const linked = linkedCode();
    if (linked) setChoice({ code: linked, made: false });
  }, []);

  const share = async () => {
    const text = `Join my JeevanVaani team. Open ${teamLink(code || "")} or type the code ${showCode(code || "")} in the app.`;
    if (navigator.share) await navigator.share({ text }).catch(() => undefined); // closing the share sheet is not an error
    else {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    }
  };

  if (code)
    return (
      <Card title="Team">
        <p className="text-center text-display font-extrabold tracking-widest">{showCode(code)}</p>
        <p className="mb-4 mt-1 text-center text-meta text-muted">Any phone or computer with this code shares calls. Give it only to your team.</p>
        <button type="button" className="btn btn-soft w-full" onClick={() => void action.run(share)}>
          <Copy {...ICON} /> {copied ? "Link copied" : "Invite others"}
        </button>
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
    );
  return (
    <Card title="Share calls with other phones">
      <p className="mb-3 text-meta text-muted">Make a code here, then type it on the other phones. Calls already on this phone stay on this phone.</p>
      <TeamInput value={choice} onChange={setChoice} />
      <ErrorLine>{action.error}</ErrorLine>
      <button
        type="button"
        className="btn btn-primary mt-3 w-full"
        disabled={!choice.code || action.busy}
        onClick={() =>
          void action.run(async () => {
            await enterTeam(choice);
            window.location.reload();
          })
        }
      >
        <Users {...ICON} /> {action.busy ? "Connecting" : "Start sharing"}
      </button>
    </Card>
  );
}
