/**
 * What a click shows while the next screen is read.
 *
 * Every screen reads a live database on each request, so without this a click
 * changed nothing until the whole page had arrived, and the app felt stuck. This
 * answers the click at once with the shape every screen shares — a header and a
 * column of cards — and the real page replaces it as soon as it is ready.
 */
export default function Loading() {
  return (
    <div
      className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">טוען…</span>
      <div aria-hidden="true" className="animate-pulse">
        <div className="h-3 w-20 rounded-full bg-stone-900/[0.06]" />
        <div className="mt-3 h-8 w-48 rounded-lg bg-stone-900/[0.08]" />
        <div className="mt-2 h-3.5 w-72 max-w-full rounded-full bg-stone-900/[0.05]" />

        <div className="rounded-card bg-surface shadow-card mt-8 p-5 sm:p-7">
          <div className="h-3 w-16 rounded-full bg-stone-900/[0.06]" />
          <div className="mt-3 h-10 w-56 max-w-full rounded-lg bg-stone-900/[0.08]" />
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex items-center gap-3">
                <div className="h-16 w-16 shrink-0 rounded-full border-[10px] border-stone-900/[0.06]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-full rounded-full bg-stone-900/[0.05]" />
                  <div className="h-3 w-4/5 rounded-full bg-stone-900/[0.05]" />
                  <div className="h-3 w-3/5 rounded-full bg-stone-900/[0.05]" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {[0, 1].map((index) => (
          <div key={index} className="rounded-card bg-surface shadow-card mt-6 p-5 sm:p-6">
            <div className="h-3 w-24 rounded-full bg-stone-900/[0.06]" />
            <div className="mt-4 space-y-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center justify-between gap-6">
                  <div className="h-3.5 w-40 rounded-full bg-stone-900/[0.05]" />
                  <div className="h-3.5 w-20 rounded-full bg-stone-900/[0.07]" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
