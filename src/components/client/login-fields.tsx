"use client";

import { Eye, EyeOff } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState, type ComponentProps } from "react";
import { Input } from "@/components/ui";

/**
 * Password input with a visible "Show" / "Hide" button (DESIGN_PLAN.md §5.7). The button's
 * name contains its visible word ("Show password"), so speech-input users can say what they
 * see (WCAG 2.5.3); the field is 48 px with the 3:1 input border.
 */
export function PasswordInput(props: ComponentProps<"input">) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? "text" : "password"} className="min-h-12 pr-24 text-base" />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute right-1.5 top-1/2 inline-flex min-h-9 -translate-y-1/2 items-center gap-1.5 rounded-control px-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
        aria-label={show ? "Hide password" : "Show password"}
      >
        {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

/** Carries ?next= through the login form (validated on the server). */
export function NextField() {
  const next = useSearchParams().get("next") ?? "";
  return <input type="hidden" name="next" value={next} />;
}
