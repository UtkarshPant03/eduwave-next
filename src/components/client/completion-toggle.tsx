"use client";

import { Check } from "lucide-react";
import { useOptimistic, useTransition } from "react";
import { setCompletion } from "@/app/actions/student";

/** "Mark as done" checkbox with an optimistic tick. */
export function CompletionToggle({ courseId, itemId, done }: { courseId: string; itemId: string; done: boolean }) {
  const [optimistic, setOptimistic] = useOptimistic(done);
  const [, start] = useTransition();
  return (
    <button
      onClick={() =>
        start(async () => {
          setOptimistic(!optimistic);
          await setCompletion(courseId, itemId, !optimistic);
        })
      }
      role="checkbox"
      aria-checked={optimistic}
      aria-label={optimistic ? "Mark as not done" : "Mark as done"}
      title={optimistic ? "Done" : "Mark as done"}
      className={`grid size-6 shrink-0 place-items-center rounded-control border transition ${
        optimistic ? "border-success bg-success text-on-success animate-pop" : "border-border-input bg-surface hover:border-success"
      }`}
    >
      {optimistic && <Check className="size-3.5" strokeWidth={3} />}
    </button>
  );
}
