import { LogOut } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { logout } from "@/app/actions/auth";
import { getCurrentUser } from "@/lib/auth/dal";
import { Logo } from "./brand";
import { PrefScope } from "./pref-scope";
import { CommandPalette, PaletteButton } from "./client/command-palette";
import { NotificationBell } from "./client/notification-bell";
import { BottomNav } from "./client/bottom-nav";
import { ActiveNav, MobileNav, StaticNav, type NavItem } from "./client/sidebar-nav";
import { ThemeToggle } from "./client/theme-toggle";
import { UserMenu } from "./client/user-menu";
import { Avatar, PageSkeleton } from "./ui";

const ROLE_LABEL = { admin: "Administration", instructor: "Instructor", student: "Student" } as const;

/**
 * Layout chrome for signed-in areas. The sidebar is static and prerenders instantly;
 * only the user menu, the active highlight and the page content wait for the
 * request (each behind its own Suspense boundary).
 */
export function AppShell({ role, links, more, children }: { role: keyof typeof ROLE_LABEL; links: NavItem[]; more?: NavItem[]; children: ReactNode }) {
  const home = `/${role}`;
  const logoutForm = (
    <form action={logout}>
      <button className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-foreground">
        <LogOut className="size-4" aria-hidden /> Sign out
      </button>
    </form>
  );
  // Students get the phone bottom tab bar (`more` lists the pages behind "More"); staff keep
  // the menu drawer.
  const tabbar = Boolean(more);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r border-border bg-surface px-3 py-5 lg:flex">
        <div className="px-2">
          <Logo href={home} subtitle={ROLE_LABEL[role]} />
        </div>
        {/* p-1: room for the 2 px focus ring and its 2 px offset inside the scrolling nav. */}
        <nav aria-label="Main" className="-mx-1 flex-1 overflow-y-auto p-1">
          <Suspense fallback={<StaticNav links={links} />}>
            <ActiveNav links={links} />
          </Suspense>
        </nav>
      </aside>

      <div className={`flex min-w-0 flex-col ${tabbar ? "ew-has-tabbar lg:pb-0" : ""}`}>
        {/* flex-wrap: at 320 px with text spacing or longer translated labels the controls wrap instead of scrolling the page. */}
        <header className="ew-sticky ew-app-header sticky top-0 z-40 flex flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
          {!tabbar && (
            <Suspense fallback={<span className="size-9 lg:hidden" />}>
              <MobileNav links={links} header={<Logo href={home} />} footer={logoutForm} />
            </Suspense>
          )}
          <div className="lg:hidden">
            <Logo href={home} compact />
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <PaletteButton />
            <NotificationBell />
            <ThemeToggle />
            <Suspense fallback={<span className="size-9" />}>
              <HeaderUser role={role} logoutForm={logoutForm} />
            </Suspense>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
          {/* Display preferences (colour intensity, Save-Data) are read from the request here, so
              the page streams in with the right look and nothing flashes. */}
          <Suspense fallback={<PageSkeleton />}>
            <PrefScope>{children}</PrefScope>
          </Suspense>
        </main>
        {more && (
          <Suspense fallback={null}>
            <BottomNav more={more} extras={<><ThemeToggle row />{logoutForm}</>} />
          </Suspense>
        )}
      </div>
      <CommandPalette links={links} />
    </div>
  );
}

async function HeaderUser({ role, logoutForm }: { role: string; logoutForm: ReactNode }) {
  const user = await getCurrentUser();
  if (!user) return null;
  return <UserMenu avatar={<Avatar name={user.name} id={user.id} size="sm" />} name={user.name} role={user.role} accountHref={`/${role}/account`} logout={logoutForm} />;
}
