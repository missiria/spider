"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  FileText,
  Globe2,
  Inbox,
  ListChecks,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowRightLeft,
  Settings,
} from "lucide-react";
import { getMe } from "@/lib/api";
import { AccountMenu } from "@/components/AccountMenu";
import { onSignOutElsewhere, startHeartbeat } from "@/lib/authSync";
import { PreviewBanner } from "@/components/PreviewBanner";
import { SpiderLogo } from "@/components/SpiderLogo";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/properties", label: "Properties", icon: Globe2 },
  { href: "/opportunities", label: "Opportunities", icon: Inbox },
  { href: "/indexing", label: "Indexing", icon: ListChecks },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/transfers", label: "Transfers", icon: ArrowRightLeft },
  { href: "/system", label: "System", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

const SIDEBAR_KEY = "spider-sidebar";

function readCollapsed(): boolean {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_KEY);
    if (saved) return saved === "collapsed";
    // phones: the open sidebar would leave the page about 100 px of width
    return window.matchMedia("(max-width: 767px)").matches;
  } catch {
    return false;
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(readCollapsed());
  }, []);

  // MISS-0199: leave at once when another tab signs out; heartbeat keeps presence fresh and
  // re-checks the session when the tab comes back (a 401 sends the tab to /login)
  useEffect(() => {
    // signed out elsewhere: /login sends the tab back to the app when another account of
    // this browser took over; switched elsewhere: reload as the new account (MISS-0206)
    const stopListening = onSignOutElsewhere(
      () => window.location.replace("/login"),
      () => window.location.replace("/"),
    );
    const stopHeartbeat = startHeartbeat(() => {
      void getMe().catch(() => undefined);
    });
    return () => {
      stopListening();
      stopHeartbeat();
    };
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? "collapsed" : "open");
      } catch {
        /* per-browser convenience only */
      }
      return next;
    });
  };

  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <div className="flex min-h-screen">
      <aside
        className={`sticky top-0 flex h-screen shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ${collapsed ? "w-14" : "w-56"}`}
        aria-label="Sidebar"
      >
        <div
          className={`flex h-14 items-center border-b border-border ${collapsed ? "justify-center" : "justify-between px-4"}`}
        >
          {!collapsed && (
            <Link
              href="/"
              className="flex items-center gap-2 font-semibold tracking-tight"
            >
              <SpiderLogo />
            </Link>
          )}
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Open sidebar" : "Close sidebar"}
            className="rounded-md p-1.5 text-muted hover:bg-surface-muted hover:text-foreground"
          >
            <ToggleIcon className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <nav
          className={`flex flex-1 flex-col gap-1 text-sm ${collapsed ? "items-center p-2" : "p-3"}`}
          aria-label="Main"
        >
          {NAV.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                title={collapsed ? label : undefined}
                className={`flex items-center gap-3 rounded-md transition-colors ${collapsed ? "justify-center p-2" : "px-3 py-2"} ${
                  active
                    ? "bg-primary-soft font-medium text-primary"
                    : "text-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                {!collapsed && label}
                {collapsed && <span className="sr-only">{label}</span>}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-end border-b border-border bg-surface px-4 lg:px-8">
          <AccountMenu />
        </header>
        <PreviewBanner />
        <main className="min-w-0 flex-1 px-3 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
