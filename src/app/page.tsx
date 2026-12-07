import Link from "next/link";
import { ArrowRight, BarChart3, CheckCircle2, FileUp, GraduationCap, KeyRound, Layers, Lock, ShieldCheck, Users } from "lucide-react";
import { Logo } from "@/components/brand";
import { ProductShot, UniversityLogo } from "@/components/product-shot";
import { buttonClass, IconChip } from "@/components/ui";

// Three groups of four short items (DESIGN_PLAN.md §5.7, P8), instead of twelve grey paragraphs.
const GROUPS = [
  {
    icon: Layers,
    title: "Learn",
    items: [
      "Courses laid out week by week, with materials, quizzes and live classes",
      "Continue where you left off, on a phone or a laptop",
      "Course discussions and announcements",
      "Live classes on Jitsi Meet: no licence fees, no installs",
    ],
  },
  {
    icon: FileUp,
    title: "Submit and test",
    items: [
      "Assignments with files or text, versions and late windows",
      "Server-timed quizzes; answer keys stay hidden until the deadline",
      "A receipt for every submission",
      "Written feedback and feedback files from your instructors",
    ],
  },
  {
    icon: BarChart3,
    title: "Track progress",
    items: [
      "One list of what is due next across all courses",
      "A calendar of every deadline and live class",
      "Grades per course with a provisional GPA",
      "Gradebooks with CSV export for instructors",
    ],
  },
];

const ROLES = [
  {
    icon: GraduationCap,
    title: "For students",
    points: ["One dashboard for every course and deadline", "Submit work, take quizzes, track grades", "Discuss with classmates in course forums", "Study timer and personal to-do list"],
  },
  {
    icon: Users,
    title: "For instructors",
    points: ["Build courses week by week", "Grade submissions with feedback in one place", "See which questions the class finds hardest", "Announce, schedule live classes and export grades"],
  },
  {
    icon: KeyRound,
    title: "For administrators",
    points: ["Provision users individually or by CSV", "Create courses and assign instructors", "Deactivate accounts instantly", "Site-wide audit log of security events"],
  },
];

/**
 * Landing (DESIGN_PLAN.md §5.7): the university's logo (§11) beside eduWave, a hero with the headline, "Sign in" and "See what's inside" and
 * a real screenshot, then three groups of four short items, who it is for, security, and a
 * footer with the accessibility statement. Static: no request data.
 */
export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <UniversityLogo />
            <Logo />
          </div>
          <nav aria-label="Page sections" className="hidden gap-6 text-sm text-muted md:flex">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#roles" className="hover:text-foreground">Who it&apos;s for</a>
            <a href="#security" className="hover:text-foreground">Security</a>
          </nav>
          <Link href="/login" className={`${buttonClass()} ml-auto`}>
            Sign in <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </header>

      <main className="flex-1">
        <section className="border-b border-border bg-panel">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:py-20">
            <div>
              <p className="text-sm font-semibold text-muted">Learning management system</p>
              <h1 className="mt-2 max-w-xl text-display font-bold">Where university courses come together.</h1>
              <p className="mt-4 max-w-xl text-read text-muted sm:text-lg">
                Course content, assignments, quizzes, grades, discussions and live classes in one secure place for
                students, instructors and administrators.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/login" className={buttonClass("primary", "lg")}>
                  Sign in <ArrowRight className="size-4" aria-hidden />
                </Link>
                <a href="#features" className={buttonClass("secondary", "lg")}>See what&apos;s inside</a>
              </div>
              <p className="mt-6 flex items-center gap-2 text-sm text-muted">
                <Lock className="size-4 shrink-0" aria-hidden /> Accounts are issued by your institution. There is no public sign-up.
              </p>
            </div>
            <ProductShot />
          </div>
        </section>

        <section id="features" aria-labelledby="features-h" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
          <h2 id="features-h" className="text-h2 font-bold">Everything a course needs</h2>
          <p className="mt-2 max-w-2xl text-muted">Organised the way universities teach: by course, by week, by activity.</p>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {GROUPS.map(({ icon: Icon, title, items }) => (
              <section key={title} aria-labelledby={`g-${title.split(" ")[0]}`} className="rounded-card border border-border bg-surface p-5 shadow-e1">
                <h3 id={`g-${title.split(" ")[0]}`} className="flex items-center gap-3 text-title font-semibold">
                  <IconChip size="sm"><Icon /></IconChip> {title}
                </h3>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {items.map((t) => (
                    <li key={t} className="flex gap-2">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {t}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>

        <section id="roles" className="scroll-mt-20 border-y border-border bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 className="text-h2 font-bold">Built for every role on campus</h2>
            <div className="mt-8 grid gap-6 md:grid-cols-3">
              {ROLES.map(({ icon: Icon, title, points }) => (
                <div key={title} className="rounded-card border border-border bg-surface p-5 shadow-e1">
                  <h3 className="flex items-center gap-2 font-semibold">
                    <Icon className="size-5 text-accent" aria-hidden /> {title}
                  </h3>
                  <ul className="mt-4 space-y-2 text-sm">
                    {points.map((pt) => (
                      <li key={pt} className="flex gap-2">
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {pt}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="security" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr] lg:items-start">
            <div>
              <h2 className="flex items-center gap-2 text-h2 font-bold">
                <ShieldCheck className="size-6 text-accent" aria-hidden /> Academic records, protected
              </h2>
              <p className="mt-3 text-muted">
                Grades and submissions are protected by the database itself, not only by the interface, and every grade
                change is kept in a permanent history.
              </p>
            </div>
            <ul className="grid gap-3 text-sm sm:grid-cols-2">
              {[
                "Every request is authorised on the server",
                "Students can never see each other's work",
                "Server-timed, server-graded quizzes",
                "Graded work can't be deleted or overwritten",
                "Account lockout and session revocation",
                "Audit log for security and academic events",
              ].map((t) => (
                <li key={t} className="flex gap-2 rounded-control border border-border bg-surface p-3">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {t}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted sm:px-6">
          <span>eduWave Learning Management System</span>
          <span className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href="/accessibility" className="underline underline-offset-4 hover:text-foreground">Accessibility statement</Link>
            <Link href="/login" className="underline underline-offset-4 hover:text-foreground">Sign in</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
