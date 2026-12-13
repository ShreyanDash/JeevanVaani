import { LANGS, OWN_NAME } from "@/lib/prefs";
import { LANG_NAME } from "@/lib/speech";
import type { Lang } from "@/lib/types";

export function LangPicker({ value, onChange }: { value: Lang; onChange: (l: Lang) => void }) {
  return (
    <div role="group" aria-label="Language" className="flex rounded-full bg-raised p-1">
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={value === l}
          aria-label={LANG_NAME[l]}
          onClick={() => onChange(l)}
          className={`min-h-[44px] flex-1 rounded-full px-3 font-bold transition ${value === l ? "tile" : "text-muted"}`}
        >
          {OWN_NAME[l]}
        </button>
      ))}
    </div>
  );
}
