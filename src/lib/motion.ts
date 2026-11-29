/**
 * Motion helpers for client code (DESIGN_PLAN.md §4.8). CSS motion already stops under
 * `prefers-reduced-motion: reduce` (globals.css); scrolling started from JavaScript has to
 * ask, so every `scrollIntoView` / `scrollTo` passes `behavior: scrollBehavior()`.
 */
export function scrollBehavior(): ScrollBehavior {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "auto";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
