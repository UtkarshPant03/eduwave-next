import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/brand";

export const metadata: Metadata = { title: "Accessibility statement" };

/**
 * Accessibility statement (DESIGN_PLAN.md §5.7, IN A1), linked from sign-in and the landing
 * footer. Static text, no request data. It states the target and how it is checked, and
 * lists known limits plainly; it does not claim a formal conformance audit.
 */
export default function AccessibilityPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-3 sm:px-6">
          <Logo />
          <Link href="/login" className="ml-auto text-sm font-medium text-accent underline underline-offset-4">Sign in</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="text-h1 font-bold">Accessibility statement</h1>
        <p className="mt-2 text-sm text-muted">Last reviewed 3 December 2026.</p>
        <div className="mt-8 max-w-[65ch] space-y-8 text-read">
          <section aria-labelledby="target-h">
            <h2 id="target-h" className="text-h2 font-bold">Our aim</h2>
            <p className="mt-2">
              eduWave aims to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA, so that students and
              staff can use it with a keyboard, a screen reader, zoom up to 400%, large text, a phone, or a Windows Contrast
              theme. It has not had a formal external audit yet.
            </p>
          </section>
          <section aria-labelledby="how-h">
            <h2 id="how-h" className="text-h2 font-bold">How it is checked</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>Automated scans (axe-core, WCAG 2.0 to 2.2 A and AA) of the main pages for students, instructors and administrators, in the light and dark themes and at phone width, on every change.</li>
              <li>A test of the contrast of every colour pairing in both themes (4.5:1 for text, 3:1 for controls and focus rings).</li>
              <li>Checks that pages don&apos;t scroll sideways at 320 px with larger text spacing, that focus stays visible and uncovered when zoomed, and that animations stop when you ask your device to reduce motion.</li>
              <li>Status is always shown with words and an icon, never by colour alone.</li>
            </ul>
          </section>
          <section aria-labelledby="limits-h">
            <h2 id="limits-h" className="text-h2 font-bold">Known limits</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>Full manual passes with screen readers (NVDA, TalkBack) and Windows Contrast themes are not finished yet.</li>
              <li>Whiteboards are drawing tools and can be hard to use without a mouse, pen or touch.</li>
              <li>Live classes open in Jitsi Meet, a separate service with its own accessibility.</li>
              <li>The interface is in English only. Hindi text in course content is shown with your device&apos;s own font.</li>
              <li>Files that instructors upload (PDFs, slides) are only as accessible as they were made.</li>
            </ul>
          </section>
          <section aria-labelledby="help-h">
            <h2 id="help-h" className="text-h2 font-bold">Getting help</h2>
            <p className="mt-2">
              If something in eduWave is hard to use, tell your instructor or your institution&apos;s IT helpdesk. Say which
              page it was and what you were trying to do, so it can be fixed. You can also ask for course material in
              another format.
            </p>
          </section>
          <section aria-labelledby="pref-h">
            <h2 id="pref-h" className="text-h2 font-bold">Settings that help</h2>
            <p className="mt-2">
              After signing in, Profile &amp; security has a Display setting: Calm uses less colour. The theme button
              switches between light and dark. eduWave follows your device&apos;s reduced-motion and data-saver settings.
            </p>
          </section>
        </div>
      </main>
      <footer className="border-t border-border bg-surface">
        <div className="mx-auto max-w-3xl px-4 py-6 text-sm text-muted sm:px-6">eduWave Learning Management System</div>
      </footer>
    </div>
  );
}
