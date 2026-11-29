"use client";

import type { ReactNode } from "react";
import { buttonClass, cx } from "@/components/ui";

/**
 * The course page's Continue button (DESIGN_PLAN.md §5.2, §5.9). A real link to
 * `#item-<id>` (works without JavaScript); with JavaScript it updates the hash without the
 * browser's instant jump and lets <Tabs> switch to the tab holding the item, open its week,
 * scroll to it (smoothly unless reduced motion is on) and outline it briefly.
 */
export function ContinueLink({ itemId, children, className, variant = "primary" }: { itemId: string; children: ReactNode; className?: string; variant?: "primary" | "secondary" }) {
  const target = `#item-${itemId}`;
  return (
    <a
      href={target}
      className={cx(buttonClass(variant), className)}
      onClick={(e) => {
        e.preventDefault();
        history.replaceState(null, "", target);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }}
    >
      {children}
    </a>
  );
}
