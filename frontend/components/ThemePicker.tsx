"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { savedTheme, saveTheme, type Theme } from "@/lib/theme";
import { ICON } from "./ui";

const CHOICES = [
  ["light", "Day", Sun],
  ["dark", "Night", Moon],
] as const;

export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => setTheme(savedTheme()), []);
  return (
    <div role="group" aria-label="Theme" className="flex rounded-full bg-raised p-1">
      {CHOICES.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          aria-pressed={theme === id}
          onClick={() => {
            saveTheme(id);
            setTheme(id);
          }}
          className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-3 font-bold transition ${theme === id ? "tile" : "text-muted"}`}
        >
          <Icon {...ICON} /> {label}
        </button>
      ))}
    </div>
  );
}
