"use client";

import { useEffect, useId, useRef } from "react";

/**
 * A modal sheet on the native `<dialog>`: the browser traps focus, Escape closes it
 * and the page behind cannot be clicked. Centred on a wide screen, it rises from the
 * bottom on a phone (globals.css `.sheet`).
 *
 * A click on the backdrop closes it — but only a click that both started and ended
 * there, so selecting text in a field and letting go outside never throws away what
 * was typed. The body scrolls; the header and the footer stay put.
 */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOnBackdrop = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) onClose();
        pressedOnBackdrop.current = false;
      }}
    >
      {open ? (
        <div className="flex max-h-[inherit] flex-col">
          <header className="flex items-start justify-between gap-4 px-6 pt-5 pb-4">
            <div className="min-w-0">
              <h2 id={titleId} className="title text-lg font-semibold text-stone-900">
                {title}
              </h2>
              {subtitle === undefined ? null : <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="סגירה"
              className="-m-1 shrink-0 rounded-full p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
            >
              <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
              </svg>
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">{children}</div>
          {footer === undefined ? null : (
            <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-6 py-4">{footer}</footer>
          )}
        </div>
      ) : null}
    </dialog>
  );
}

/** The buttons a sheet's footer is made of. */
export function SheetButton({
  kind = "secondary",
  children,
  ...props
}: { kind?: "primary" | "secondary" | "danger" | "quiet-danger" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = {
    primary: "bg-stone-900 text-white hover:bg-stone-700 disabled:bg-stone-300",
    secondary: "bg-white text-stone-800 ring-1 ring-stone-900/10 hover:bg-stone-50 disabled:text-stone-400",
    danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
    "quiet-danger": "text-red-700 hover:bg-red-50 disabled:text-red-300",
  }[kind];
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-10 items-center justify-center rounded-xl px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed ${look} ${props.className ?? ""}`}
    >
      {children}
    </button>
  );
}
