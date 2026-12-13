"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { savedTheme, saveTheme, type Theme } from "@/lib/theme";
import { ICON } from "./ui";

const CHOICES = [
  ["dark", "Dark", Moon],
  ["light", "Light", Sun],
] as const;

export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>("dark");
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
