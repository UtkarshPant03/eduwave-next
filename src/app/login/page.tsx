import type { Metadata } from "next";
import { Suspense } from "react";
import { BarChart3, Clock, PenLine } from "lucide-react";
import Link from "next/link";
import { login } from "@/app/actions/auth";
import { ActionForm } from "@/components/action-form";
import { Logo } from "@/components/brand";
import { NextField, PasswordInput } from "@/components/client/login-fields";
import { ProductShot, UniversityLogo } from "@/components/product-shot";
import { Field, IconChip, Input } from "@/components/ui";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Sign-in (DESIGN_PLAN.md §5.7): a split layout. The paper panel (--panel, darker than the
 * form in dark mode) holds the university lockup (the university's logo beside eduWave, §11;
 * phones show it above the form), the headline in display type, three benefit lines and a real, theme-matched
 * dashboard screenshot. The form has 48 px fields with the 3:1 border, a visible "Show"
 * password button, a full-width primary button and no CAPTCHA (WCAG 3.3.8). Phones get the
 * form first and no screenshot. The page stays static (no request data), so it prerenders.
 */
export default function LoginPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section aria-label="About eduWave" className="order-2 hidden border-r border-border bg-panel px-10 py-10 text-foreground lg:order-1 lg:flex lg:flex-col xl:px-14">
        <div className="flex flex-wrap items-center gap-4">
          <UniversityLogo />
          <Logo subtitle="Learning portal" />
        </div>
        <p className="mt-10 max-w-lg text-display font-bold">Your courses, deadlines and grades in one place.</p>
        <ul className="mt-7 space-y-3 text-read">
          <li className="flex items-center gap-3"><IconChip size="sm"><Clock /></IconChip> See what is due next, including late windows.</li>
          <li className="flex items-center gap-3"><IconChip size="sm"><PenLine /></IconChip> Submit work and get feedback from your instructors.</li>
          <li className="flex items-center gap-3"><IconChip size="sm"><BarChart3 /></IconChip> Track grades course by course.</li>
        </ul>
        <ProductShot className="mt-10 max-w-xl" />
      </section>

      <section className="order-1 flex items-center justify-center bg-surface px-4 py-12 sm:px-8 lg:order-2">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 lg:hidden">
            <UniversityLogo />
            <Logo subtitle="Learning portal" />
          </div>
          <h1 className="text-h1 font-bold">Sign in</h1>
          <p className="mt-1.5 text-sm text-muted">Use your university email or student ID.</p>
          <div className="mt-6">
            <ActionForm action={login} submitLabel="Sign in" toastOnSuccess={false} fullWidthSubmit>
              <Suspense>
                <NextField />
              </Suspense>
              <Field label="Email or student ID">
                <Input name="identifier" autoComplete="username" required autoFocus placeholder="name@university.edu or 22CS1043" className="min-h-12 text-base" />
              </Field>
              {/* Not wrapped in <Field>/<label>: the show-password button must not become part of the input's label. */}
              <div className="grid gap-1.5 text-sm">
                <label htmlFor="password" className="font-medium">Password</label>
                <PasswordInput id="password" name="password" autoComplete="current-password" required />
              </div>
            </ActionForm>
          </div>
          <div className="mt-6 space-y-3 text-sm text-muted">
            <p>Forgot your password? Ask your instructor or the IT helpdesk to reset it.</p>
            <p>
              <Link href="/accessibility" className="font-medium text-accent underline underline-offset-4">Accessibility statement</Link>
            </p>
            <p className="text-xs">No CAPTCHA. On a shared device, sign out when you finish.</p>
          </div>
        </div>
      </section>
    </main>
  );
}
