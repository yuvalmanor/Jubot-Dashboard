"use client";

import { useState, useTransition } from "react";

import { type BalanceSaveResult, updateBalance } from "./actions";

/**
 * A balance, opened where it sits. Click the figure, type, Enter saves and Escape
 * leaves it as it was. The date is today's and is never asked for; typing over a
 * figure again the same day replaces it, so a typing error costs nothing.
 *
 * The write is a server action that answers instead of redirecting, so a figure it
 * refuses keeps the field open with the reason under it.
 *
 * An Account's balance can also note "מזה הפקדה" — how much of the change was money
 * put in. It is optional and empty by default; Enter in either field saves both.
 */
export function BalanceEditor({
  accountId,
  label,
  defaultValue,
  children,
  action = updateBalance,
  fields,
  what = "היתרה",
  contribution,
}: {
  /** The Account whose balance this is; ignored when `fields` names something else. */
  accountId?: string;
  /** The account's name, so the opened field says whose balance it is. */
  label: string;
  /** The current balance as a plain decimal, or empty when none was ever typed. */
  defaultValue: string;
  /** The figure as the line draws it. */
  children: React.ReactNode;
  /** The write — an Account's balance by default, or a Position's amount, or a Total Cost. */
  action?: (form: FormData) => Promise<BalanceSaveResult>;
  /** The hidden fields that say what is being written. */
  fields?: Record<string, string>;
  /** What the figure is, for the field's label: `היתרה`, `הסכום`, `העלות הכוללת`. */
  what?: string;
  /**
   * Offer "מזה הפקדה" beside the figure: the Contribution already noted today, as a
   * plain decimal, or empty. Left undefined, the field is not offered.
   */
  contribution?: string;
}) {
  const hidden = fields ?? { accountId: accountId ?? "" };
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const close = () => {
    setEditing(false);
    setMessage(null);
  };
  const escapeCloses = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`עדכון ${what} של ${label}`}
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
          const result = await action(data);
          if (result.ok) close();
          else setMessage(result.message);
        });
      }}
      className="flex flex-col items-end gap-1"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <input
        name="amount"
        type="text"
        inputMode="decimal"
        dir="ltr"
        autoComplete="off"
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        aria-label={`${what} של ${label}`}
        aria-invalid={message !== null}
        defaultValue={defaultValue}
        disabled={saving}
        onKeyDown={escapeCloses}
        className="tabular w-40 rounded-md bg-sunken px-2 py-1 text-left text-base outline-offset-1"
      />
      {contribution === undefined ? null : (
        <label className="flex items-center gap-2 text-xs text-stone-600">
          מזה הפקדה
          <input
            name="contribution"
            type="text"
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            placeholder="לא חובה"
            aria-label={`מזה הפקדה — ${label}`}
            defaultValue={contribution}
            disabled={saving}
            onKeyDown={escapeCloses}
            className="tabular w-28 rounded-md bg-sunken px-2 py-0.5 text-left text-sm outline-offset-1"
          />
        </label>
      )}
      {/* Two fields block the browser's own Enter-to-submit; a submit button restores it. */}
      <button type="submit" tabIndex={-1} className="sr-only">
        שמירה
      </button>
      <span className="text-[11px] text-stone-500">{saving ? "שומר…" : "Enter לשמירה · Esc לביטול"}</span>
      {message === null ? null : (
        <span role="alert" className="text-xs text-red-700">
          {message}
        </span>
      )}
    </form>
  );
}
