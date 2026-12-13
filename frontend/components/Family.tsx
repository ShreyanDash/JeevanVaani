"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, MessageSquareText, Plus, UsersRound, X } from "lucide-react";
import { isNative } from "@/lib/api";
import { MOST, allowFamily, family, helpText, person, placeText, saveFamily, saveTold, sendSms, smsLink, spotNow, testText, type Person, type Spot } from "@/lib/family";
import { useAction } from "@/lib/hooks";
import type { CallState, Lang } from "@/lib/types";
import { ErrorLine, ICON, Sheet } from "./ui";

export interface Draft {
  list: Person[];
  name: string;
  phone: string;
}
export const NO_FAMILY: Draft = { list: [], name: "", phone: "" };
/** Also takes a person who was typed but not yet added. */
export const finished = (d: Draft): Person[] => (d.name.trim() || d.phone.trim() ? [...d.list, person(d.name, d.phone, d.list)] : d.list);

/** Names and numbers of close people. */
export function FamilyInput({ value, onChange }: { value: Draft; onChange: (d: Draft) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const change = (next: Partial<Draft>) => {
    setProblem(null);
    onChange({ ...value, ...next });
  };
  const add = () => {
    try {
      change({ list: [...value.list, person(value.name, value.phone, value.list)], name: "", phone: "" });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // adds this person instead of sending the form around it
    add();
  };
  return (
    <div>
      {value.list.map((p) => (
        <div key={p.phone} className="mb-2 flex items-center gap-3 rounded-[20px] border border-border bg-raised py-1 pl-4 pr-1">
          <span className="min-w-0 flex-1 truncate font-bold">{p.name}</span>
          <span className="text-meta text-muted">{p.phone}</span>
          <button type="button" className="flex h-11 w-11 items-center justify-center text-muted" aria-label={`Remove ${p.name}`} onClick={() => change({ list: value.list.filter((x) => x !== p) })}>
            <X {...ICON} />
          </button>
        </div>
      ))}
      {value.list.length < MOST && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <input className="input min-w-0" aria-label="Name of the person" placeholder="Name" maxLength={30} autoComplete="off" value={value.name} onChange={(e) => change({ name: e.target.value })} onKeyDown={enter} />
            <input className="input min-w-0" aria-label="Mobile number" placeholder="Mobile number" type="tel" maxLength={18} autoComplete="off" value={value.phone} onChange={(e) => change({ phone: e.target.value })} onKeyDown={enter} />
          </div>
          <button type="button" className="btn btn-soft mt-2 w-full" onClick={add}>
            <Plus {...ICON} /> Add person
          </button>
        </>
      )}
      <ErrorLine>{problem}</ErrorLine>
    </div>
  );
}

const names = (list: Person[]) => list.map((p) => p.name).join(", ");
const missed = (all: Person[], sent: Person[]) => names(all.filter((p) => !sent.includes(p)));

/** One row that shows who is told, and opens the list. */
export function FamilyRow({ name, lang }: { name: string; lang: Lang }) {
  const [draft, setDraft] = useState(NO_FAMILY);
  const [saved, setSaved] = useState<Person[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const action = useAction();
  useEffect(() => setSaved(family()), []);

  const show = () => {
    setDraft({ ...NO_FAMILY, list: saved });
    setNote(null);
    action.clear();
    setOpen(true);
  };
  const store = () => {
    const list = finished(draft);
    saveFamily(list);
    setSaved(list);
    setDraft({ ...NO_FAMILY, list });
    return list;
  };
  const save = () =>
    void action.run(async () => {
      const list = store();
      setOpen(false);
      if (list.length) await allowFamily();
    });
  const test = () =>
    void action.run(async () => {
      setNote(null);
      const list = store();
      if (!list.length) throw new Error("Add a person first.");
      const sent = await sendSms(list, testText(name, lang));
      if (sent.length) setNote(`SMS sent to ${names(sent)}.`);
      if (sent.length < list.length) throw new Error(`Not sent to ${missed(list, sent)}. Check the number, the signal and your SMS balance.`);
    });

  return (
    <>
      <button type="button" onClick={show} className="card flex w-full items-center gap-4 p-[18px] text-left transition active:scale-[.98]">
        <span className="tile flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
          <UsersRound {...ICON} size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-extrabold">{saved.length ? "Close family" : "Add close family"}</span>
          <span className="block truncate text-meta font-medium text-muted">{saved.length ? `SMS goes to ${names(saved)}` : "They get an SMS when you need help"}</span>
        </span>
        <ChevronRight {...ICON} className="shrink-0 text-border-strong" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Close family or friends">
        <p className="mb-4 text-muted">When you ask for help, they get an SMS with your problem and your place. Tell them first. The numbers stay on this phone.</p>
        <FamilyInput value={draft} onChange={setDraft} />
        {note && (
          <p className="mt-3 font-bold text-green-ink" role="status">
            {note}
          </p>
        )}
        <ErrorLine>{action.error}</ErrorLine>
        <div className="mt-5 flex flex-col gap-2">
          <button type="button" className="btn btn-primary" disabled={action.busy} onClick={save}>
            Save
          </button>
          {isNative() && (
            <button type="button" className="btn" disabled={action.busy} onClick={test}>
              {action.busy ? "Please wait" : "Send a test SMS"}
            </button>
          )}
        </div>
        <p className="mt-3 text-center text-label text-muted">{isNative() ? "Your SIM plan's normal SMS price applies." : "A website cannot send SMS itself. It opens the message, and you press send."}</p>
      </Sheet>
    </>
  );
}

const WAIT_S = 10;

/**
 * Tells the family about this call. The app counts down first, so a mistake can be stopped, and sends again only if the call becomes RED.
 * Mount it with key={call id}. Sample calls never send anything.
 */
export function FamilyAlert({ state, name, lang }: { state: CallState; name: string; lang: Lang }) {
  const [people] = useState<Person[]>(family);
  const [left, setLeft] = useState<number | null>(null); // seconds until it is sent
  const [told, setTold] = useState<null | "AMBER" | "RED">(null);
  const [stopped, setStopped] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const looking = useRef<Promise<Spot | null> | null>(null);
  const action = useAction();
  const native = isNative();
  const level = state.incident?.level;
  const sample = state.call.replaying || state.transcript.some((l) => l.source === "scripted");
  const ready = !!people.length && !sample && !!state.transcript.length;
  const known = state.assessment?.primary_rule !== "DEF-01"; // a call that only said hello should not worry anybody
  const due = ready && native && !stopped && known && ((level === "RED" && told !== "RED") || (level === "AMBER" && !told));

  const look = (again = false): Promise<Spot | null> => {
    if (!looking.current || again)
      looking.current = spotNow().then((s) => {
        if (s) setSpot(s);
        return s;
      });
    return looking.current;
  };
  useEffect(() => {
    if (ready) void look();
  }, [ready]);
  useEffect(() => {
    if (due && state.call.status === "active") setLeft((s) => s ?? WAIT_S);
  }, [due, level]);

  const tell = async (text: string, done: string, place: boolean) => {
    setNote(null);
    const sent = await sendSms(people, text);
    if (sent.length) {
      setNote(`${done} ${names(sent)}.`);
      saveTold({ call: state.call.id, names: sent.map((p) => p.name), place });
    }
    if (sent.length < people.length) throw new Error(`SMS not sent to ${missed(people, sent)}.`);
  };
  const send = () => {
    setLeft(null);
    setTold(level === "RED" ? "RED" : "AMBER");
    void action.run(async () => {
      const here = await Promise.race([look(), new Promise<null>((r) => setTimeout(r, 8000, null))]);
      await tell(helpText(state, name, lang, here), here ? "SMS and place sent to" : "Place not found. SMS sent to", !!here);
    });
  };
  const sendPlace = () =>
    void action.run(async () => {
      const here = await look(true);
      if (!here) throw new Error("Your place was not found. Turn on location.");
      await tell(placeText(name, lang, here), "New place sent to", true);
    });
  const latest = useRef(send);
  latest.current = send;
  useEffect(() => {
    if (left === null || action.busy) return;
    const id = setTimeout(() => (left > 0 ? setLeft(left - 1) : latest.current()), 1000);
    return () => clearTimeout(id);
  }, [left, action.busy]);

  if (!ready) return null;
  // One line high, so "Do this now" stays on the screen.
  const href = smsLink(people, helpText(state, name, lang, spot));
  const small = "btn btn-sm shrink-0 px-4";
  return (
    <section className="card flex items-center gap-2 py-2.5 pl-[18px] pr-2.5" aria-label="Family">
      <p className={`min-w-0 flex-1 text-meta font-bold leading-snug ${action.error ? "text-red-ink" : note ? "text-green-ink" : ""}`} role={left === null ? "status" : undefined}>
        {!native
          ? spot
            ? "Your problem and place are in the message."
            : "Allow location to add your place."
          : action.busy
            ? `Sending SMS to ${names(people)}`
            : left !== null
              ? `SMS to ${names(people)} in ${left}s`
              : action.error || note || `Tell ${names(people)}?`}
      </p>
      {!native ? (
        <a className={`${small} btn-primary`} href={href}>
          <MessageSquareText {...ICON} size={18} /> Send SMS
        </a>
      ) : action.busy ? null : left !== null ? (
        <>
          <button
            type="button"
            className={small}
            onClick={() => {
              setLeft(null);
              setStopped(true);
            }}
          >
            Do not send
          </button>
          <button type="button" className={`${small} btn-primary`} onClick={send}>
            Send
          </button>
        </>
      ) : action.error ? (
        <>
          <a className={small} href={href}>
            By hand
          </a>
          <button type="button" className={`${small} btn-primary`} onClick={send}>
            Again
          </button>
        </>
      ) : (
        <button type="button" className={small} onClick={told ? sendPlace : send}>
          {told ? "Send new place" : "Send SMS"}
        </button>
      )}
    </section>
  );
}
