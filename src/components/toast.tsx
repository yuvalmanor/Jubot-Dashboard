"use client";

import { useEffect, useState } from "react";

/**
 * One line that says what just happened, at the bottom of the screen, gone after a
 * few seconds. Anything on the page can raise one with `toast(message)`; the
 * `<Toaster />` the page renders shows it.
 */

const EVENT = "jubot:toast";

export function toast(message: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: message }));
}

export function Toaster() {
  const [shown, setShown] = useState<{ id: number; message: string } | null>(null);

  useEffect(() => {
    const show = (event: Event) => setShown({ id: Date.now(), message: (event as CustomEvent<string>).detail });
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);

  useEffect(() => {
    if (shown === null) return;
    const timer = window.setTimeout(() => setShown(null), 3500);
    return () => window.clearTimeout(timer);
  }, [shown]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" role="status" aria-live="polite">
      {shown === null ? null : (
        <p key={shown.id} className="toast rounded-full bg-stone-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
          <bdi>{shown.message}</bdi>
        </p>
      )}
    </div>
  );
}
