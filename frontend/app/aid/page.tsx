"use client";
import { useState } from "react";
import { Volume2 } from "lucide-react";
import { CprBeat } from "@/components/CprBeat";
import { LangPicker } from "@/components/LangPicker";
import { Shell } from "@/components/Shell";
import { ErrorLine, Fold, ICON } from "@/components/ui";
import { useApi, useSession } from "@/lib/hooks";
import { useLang } from "@/lib/prefs";
import { isRecorded, speak } from "@/lib/speech";
import type { Scripts } from "@/lib/types";

export default function Aid() {
  const session = useSession();
  const [lang, setLang] = useLang();
  const { data, error } = useApi<Scripts>("/scripts");
  const [message, setMessage] = useState<string | null>(null);
  return (
    <Shell session={session} permission="security.view" title="First aid" note="What to do until help arrives">
      <div className="mx-auto max-w-[560px]">
        <LangPicker value={lang} onChange={setLang} />
        <ErrorLine>{error || message}</ErrorLine>
        <div className="mt-4 flex flex-col gap-3">
          {Object.entries(data?.scripts || {}).map(([id, s]) => (
            <Fold key={id} title={s.title}>
              <p className="text-lg">{s[lang]}</p>
              {lang !== "en" && <p className="mt-2 text-meta text-muted">{s.en}</p>}
              <button type="button" className="btn btn-soft mt-4" onClick={() => void speak(s[lang], lang).then((r) => setMessage(r.ok ? null : r.message))}>
                <Volume2 {...ICON} /> Listen
              </button>
              {isRecorded(s[lang]) && <p className="mt-2 text-label text-muted">Computer voice by Gnani.ai</p>}
              {id === "not_breathing" && <CprBeat />}
            </Fold>
          ))}
        </div>
        <p className="mt-5 text-center text-label text-muted">These texts are waiting for a doctor and a language expert to review them.</p>
      </div>
    </Shell>
  );
}
