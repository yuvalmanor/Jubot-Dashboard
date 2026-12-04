"use client";

import { useState, useTransition } from "react";

import { updateBalance } from "./actions";

/**
 * A balance, opened where it sits. Click the figure, type, Enter saves and Escape
 * leaves it as it was. The date is today's and is never asked for; typing over a
 * figure again the same day replaces it, so a typing error costs nothing.
 *
 * The write is a server action that answers instead of redirecting, so a figure it
 * refuses keeps the field open with the reason under it.
 */
export function BalanceEditor({
  accountId,
  label,
  defaultValue,
  children,
}: {
  accountId: string;
  /** The account's name, so the opened field says whose balance it is. */
  label: string;
  /** The current balance as a plain decimal, or empty when none was ever typed. */
  defaultValue: string;
  /** The figure as the line draws it. */
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const close = () => {
    setEditing(false);
    setMessage(null);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`עדכון היתרה של ${label}`}
        className="cursor-text rounded-md px-1 text-start hover:bg-stone-900/5"
      >
        {children}
      </button>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startSaving(async () => {
          const result = await updateBalance(data);
          if (result.ok) close();
          else setMessage(result.message);
        });
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="accountId" value={accountId} />
      <input
        name="amount"
        type="text"
        inputMode="decimal"
        dir="ltr"
        autoComplete="off"
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        aria-label={`היתרה של ${label}`}
        aria-invalid={message !== null}
        defaultValue={defaultValue}
        disabled={saving}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
        className="tabular w-40 rounded-md bg-sunken px-2 py-1 text-left text-base outline-offset-1"
      />
      <span className="text-[11px] text-stone-500">{saving ? "שומר…" : "Enter לשמירה · Esc לביטול"}</span>
      {message === null ? null : (
        <span role="alert" className="text-xs text-red-700">
          {message}
        </span>
      )}
    </form>
  );
}
