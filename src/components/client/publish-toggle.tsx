"use client";

import { useOptimistic, useTransition } from "react";
import { setCoursePublished } from "@/app/actions/admin";

/** Accessible switch that publishes/hides a course. */
export function PublishToggle({ courseId, published }: { courseId: string; published: boolean }) {
  const [on, setOn] = useOptimistic(published);
  const [, start] = useTransition();
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={on ? "Hide course from students" : "Publish course"}
      onClick={() => start(async () => { setOn(!on); await setCoursePublished(courseId, !on); })}
      // Off: outlined track (3:1 border) with a grey thumb; on: primary track with an on-primary thumb.
      className={`relative inline-flex h-5 w-9 items-center rounded-full border transition ${on ? "border-transparent bg-primary" : "border-border-input bg-surface"}`}
    >
      <span className={`inline-block size-3.5 rounded-full transition ${on ? "translate-x-[18px] bg-on-primary" : "translate-x-0.5 bg-border-input"}`} />
    </button>
  );
}
