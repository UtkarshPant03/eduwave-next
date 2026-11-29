"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

type Theme = "system" | "light" | "dark";
const ORDER: Theme[] = ["system", "light", "dark"];
const ICON = { system: Monitor, light: Sun, dark: Moon };

const LABEL = { system: "System", light: "Light", dark: "Dark" };

/**
 * Cycles system -> light -> dark. Stored in localStorage (a per-device preference).
 * `row` is the labelled version for the phone More sheet; copies stay in sync.
 */
export function ThemeToggle({ row = false }: { row?: boolean }) {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    const read = () => {
      try {
        const saved = localStorage.getItem("theme");
        setTheme(saved === "light" || saved === "dark" ? saved : "system");
      } catch {}
    };
    // Syncing from an external store (localStorage) after mount, and when the other copy of
    // this toggle changes it, is the intended use of an effect.
    read();
    window.addEventListener("ew-theme", read);
    return () => window.removeEventListener("ew-theme", read);
  }, []);

  function next() {
    const t = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    setTheme(t);
    try {
      if (t === "system") {
        localStorage.removeItem("theme");
        delete document.documentElement.dataset.theme;
      } else {
        localStorage.setItem("theme", t);
        document.documentElement.dataset.theme = t;
      }
    } catch {}
    window.dispatchEvent(new Event("ew-theme"));
  }

  const Icon = ICON[theme];
  if (row) {
    return (
      <button onClick={next} className="flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-left text-sm hover:bg-surface-2">
        <Icon className="size-5 text-muted" aria-hidden />
        Theme: {LABEL[theme]}
        <span className="ml-auto text-xs text-muted">Change</span>
      </button>
    );
  }
  return (
    <button
      onClick={next}
      className="grid size-9 place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-foreground"
      aria-label={`Theme: ${theme}. Click to change.`}
      title={`Theme: ${theme}`}
    >
      <Icon className="size-4" />
    </button>
  );
}
