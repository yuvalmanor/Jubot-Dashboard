"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AREAS, type AreaKey } from "./areas";

/**
 * The way between areas, from any screen.
 *
 * A slim handle rests on the right edge, halfway down, so it is in reach however far
 * a long screen has been scrolled. It opens a panel that slides in from the same
 * edge: every area, the one being read marked, one click away. The handle is the
 * only thing it adds to a screen while closed.
 *
 * The panel closes on its own when a link is followed, on Esc, and on a click
 * outside it. It is absent from the sign-in page, which has nowhere to go yet.
 */
export function NavDrawer() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const handle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const prefetched = useRef(false);

  // A followed link lands on a new path; the panel's work is done.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        handle.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const target =
      panel.current?.querySelector<HTMLElement>("nav [aria-current='page']") ??
      panel.current?.querySelector<HTMLElement>("nav a");
    target?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  if (pathname === "/signin") return null;

  /** Warm every area once the hand is on its way, so the click lands on a ready route. */
  const prefetch = () => {
    if (prefetched.current) return;
    prefetched.current = true;
    router.prefetch("/");
    for (const area of AREAS) router.prefetch(area.href);
  };

  const isCurrent = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      <button
        ref={handle}
        type="button"
        aria-label="ניווט בין האזורים"
        aria-expanded={open}
        aria-controls="nav-drawer"
        onClick={() => setOpen(true)}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        className={`group fixed top-1/2 right-0 z-[55] flex h-16 w-5 -translate-y-1/2 items-center justify-center rounded-l-xl border border-r-0 border-[var(--color-line-strong)] bg-surface/85 text-stone-500 shadow-[0_4px_16px_-6px_rgba(28,25,23,0.18)] backdrop-blur-md transition-[width,color,opacity] duration-200 hover:w-8 hover:text-stone-900 focus-visible:w-8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 sm:w-6 ${
          open ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <span aria-hidden="true" className="flex flex-col gap-[3px]">
          <span className="block h-[1.5px] w-2.5 rounded-full bg-current transition-[width] group-hover:w-3.5" />
          <span className="block h-[1.5px] w-2.5 rounded-full bg-current transition-[width] group-hover:w-3.5" />
          <span className="block h-[1.5px] w-2.5 rounded-full bg-current transition-[width] group-hover:w-3.5" />
        </span>
      </button>

      <div
        aria-hidden="true"
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-[65] bg-stone-900/15 backdrop-blur-[2px] transition-opacity duration-300 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <div
        ref={panel}
        id="nav-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="ניווט"
        inert={!open}
        className={`fixed inset-y-2 right-2 z-[70] flex w-[19rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[1.375rem] border border-[var(--color-line)] bg-surface/90 shadow-[0_24px_64px_-16px_rgba(28,25,23,0.28),0_2px_6px_rgba(28,25,23,0.06)] backdrop-blur-xl transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] sm:inset-y-3 sm:right-3 ${
          open ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-[calc(100%+1rem)] opacity-0"
        }`}
      >
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <Link
            href="/"
            onClick={() => setOpen(false)}
            aria-current={isCurrent("/") ? "page" : undefined}
            className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 text-stone-900 transition-colors hover:bg-stone-900/[0.04]"
          >
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-stone-900 text-white">
              <Icon area="home" className="h-4 w-4" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">Jubot</span>
          </Link>
          <button
            type="button"
            aria-label="סגירה"
            onClick={() => {
              setOpen(false);
              handle.current?.focus();
            }}
            className="grid h-8 w-8 place-items-center rounded-full text-stone-500 transition-colors hover:bg-stone-900/[0.05] hover:text-stone-900"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <p className="px-5 pt-1 pb-2 text-[11px] font-medium tracking-wide text-stone-400">אזורים</p>
        <nav aria-label="אזורים" className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
          <ul className="space-y-0.5">
            {AREAS.map((area) => {
              const current = isCurrent(area.href);
              return (
                <li key={area.key}>
                  <Link
                    href={area.href}
                    onClick={() => setOpen(false)}
                    aria-current={current ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors ${
                      current ? "bg-stone-900/[0.06]" : "hover:bg-stone-900/[0.035]"
                    }`}
                  >
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-[0.625rem] transition-colors ${
                        current ? "bg-stone-900 text-white" : "bg-sunken text-stone-600"
                      }`}
                    >
                      <Icon area={area.key} className="h-[1.05rem] w-[1.05rem]" />
                    </span>
                    <span className="min-w-0">
                      <span className={`block text-[14px] leading-5 ${current ? "font-semibold text-stone-900" : "font-medium text-stone-800"}`}>
                        {area.title}
                      </span>
                      <span className="block truncate text-[12px] leading-4 text-stone-500">{area.note}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </>
  );
}

/** One line-drawn glyph per area, drawn on a 24-unit grid in the ink around it. */
function Icon({ area, className }: { area: AreaKey | "home"; className?: string }) {
  const paths: Record<AreaKey | "home", ReactNode> = {
    home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
    balance: (
      <>
        <path d="M4 20h16" />
        <path d="M7 16v-5M12 16V6M17 16v-8" />
      </>
    ),
    map: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4v8l5.7 5.7" />
      </>
    ),
    "net-worth": (
      <>
        <path d="m4 16 5-5 4 4 7-7" />
        <path d="M15 8h5v5" />
      </>
    ),
    projects: (
      <>
        <path d="M5 20V6a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v14" />
        <path d="M14 10h4a1 1 0 0 1 1 1v9M3.5 20h17M8.5 9h2M8.5 12.5h2M8.5 16h2" />
      </>
    ),
    rsu: (
      <>
        <ellipse cx="12" cy="7" rx="6.5" ry="2.75" />
        <path d="M5.5 7v5c0 1.5 2.9 2.75 6.5 2.75s6.5-1.25 6.5-2.75V7" />
        <path d="M5.5 12v5c0 1.5 2.9 2.75 6.5 2.75s6.5-1.25 6.5-2.75v-5" />
      </>
    ),
    savings: (
      <>
        <path d="M5 11.5a7 6 0 0 1 13.2-2.6H20v4.6h-1.6a7 7 0 0 1-2.4 2.6V19h-3v-1.6h-2.5V19h-3v-3.2A6 6 0 0 1 5 11.5Z" />
        <path d="M9.5 7.5h4M15.5 11h.01" />
      </>
    ),
    annual: (
      <>
        <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
        <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      </>
    ),
    settings: (
      <>
        <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="12" r="2" />
        <circle cx="17" cy="17" r="2" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[area]}
    </svg>
  );
}
