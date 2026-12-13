"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { toast } from "@/components/toast";

import { createProjectAction, proposeRsuAction } from "./create-actions";

/**
 * צור פרויקט's confirmation screen: one row per source, each ticked when it is ready
 * and prefilled with its amount and rate, then one button. Everything arrives as
 * plain strings.
 */

type Currency = "ILS" | "USD";

export interface CreateRow {
  readonly sourceId: string;
  readonly kind: "savings_plan" | "fund_withdrawal" | "rsu_sale" | "loan" | "other";
  readonly title: string;
  readonly kindLabel: string;
  readonly ready: boolean;
  /** Why it cannot be confirmed now: a running plan stays linked to the Project. */
  readonly why: string | null;
  readonly currency: Currency;
  /** Plain decimal prefill; empty for an RSU sale. */
  readonly amount: string;
  /** "מתוך 50,000": what the amount may reach, when that is worth showing. */
  readonly amountNote: string | null;
  /** Today's שער יציג, when the source's currency is not the Project's; null otherwise. */
  readonly rate: string | null;
  /** An RSU sale: the price offered, and what it proposes at that price. */
  readonly price: string | null;
  readonly proposal: string | null;
}

const SYMBOL: Record<Currency, string> = { ILS: "₪", USD: "$" };

const FIELD =
  "h-9 w-full rounded-lg border border-stone-200 bg-white px-2.5 text-sm text-stone-900 transition-[border-color,box-shadow] placeholder:text-stone-400 hover:border-stone-300 focus:border-stone-400 focus:ring-4 focus:ring-stone-900/5 focus:outline-none disabled:bg-stone-50 disabled:text-stone-400";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-medium text-stone-500">{label}</span>
      {children}
    </label>
  );
}

function Money({ name, defaultValue, currency, disabled, label }: { name: string; defaultValue: string; currency: Currency; disabled: boolean; label: string }) {
  return (
    <div className="relative">
      <input
        name={name}
        defaultValue={defaultValue}
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        aria-label={label}
        disabled={disabled}
        className={`${FIELD} tabular pl-7 text-left`}
      />
      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-stone-400">{SYMBOL[currency]}</span>
    </div>
  );
}

function RsuFields({ plannedId, row, disabled, on }: { plannedId: string; row: CreateRow; disabled: boolean; on: string }) {
  const [proposal, setProposal] = useState(row.proposal);
  const [shares, setShares] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const propose = (price: string) =>
    start(async () => {
      const result = await proposeRsuAction(plannedId, row.sourceId, price, on);
      setProposal(result.message);
      setShares(result.shares);
    });
  return (
    <>
      <Field label="מחיר מכירה למניה">
        <div className="relative">
          <input
            name={`price:${row.sourceId}`}
            defaultValue={row.price ?? ""}
            inputMode="decimal"
            dir="ltr"
            disabled={disabled}
            onBlur={(event) => propose(event.currentTarget.value)}
            className={`${FIELD} tabular pl-7 text-left`}
          />
          <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-stone-400">$</span>
        </div>
      </Field>
      <Field label="מניות">
        <input
          name={`shares:${row.sourceId}`}
          inputMode="numeric"
          dir="ltr"
          disabled={disabled}
          placeholder={shares === null ? "מוצע" : String(shares)}
          className={`${FIELD} tabular text-left`}
        />
      </Field>
      <p className="col-span-full text-xs text-stone-500" data-proposal={row.sourceId} aria-live="polite">
        {pending ? "מחשב…" : proposal}
      </p>
    </>
  );
}

function Row({ plannedId, row, on }: { plannedId: string; row: CreateRow; on: string }) {
  const [checked, setChecked] = useState(row.ready);
  const off = !checked;
  return (
    <li className="px-4 py-3.5" data-create-row={row.sourceId} data-ready={row.ready}>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          name={`confirm:${row.sourceId}`}
          checked={checked}
          disabled={!row.ready}
          onChange={(event) => setChecked(event.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-stone-300 accent-stone-900"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-stone-900">
            <bdi>{row.title}</bdi>
            <span className="mr-2 text-xs font-normal text-stone-400">{row.kindLabel}</span>
          </span>
          {row.why === null ? null : <span className="mt-0.5 block text-xs text-stone-500">{row.why}</span>}
        </span>
      </label>
      {row.ready ? (
        <div className="mt-2.5 grid grid-cols-2 gap-2 pr-7 sm:grid-cols-3">
          {row.kind === "rsu_sale" ? (
            <RsuFields plannedId={plannedId} row={row} disabled={off} on={on} />
          ) : (
            <Field label={row.amountNote === null ? "סכום" : `סכום · ${row.amountNote}`}>
              <Money name={`amount:${row.sourceId}`} defaultValue={row.amount} currency={row.currency} disabled={off} label={`סכום ${row.title}`} />
            </Field>
          )}
          {row.rate === null ? null : (
            <Field label="שער">
              <input
                name={`rate:${row.sourceId}`}
                defaultValue={row.rate}
                inputMode="decimal"
                dir="ltr"
                disabled={off}
                className={`${FIELD} tabular text-left`}
              />
            </Field>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function CreateProjectForm({
  plannedId,
  rows,
  today,
  currency,
  totalHint,
}: {
  plannedId: string;
  rows: readonly CreateRow[];
  today: string;
  currency: Currency;
  /** The default Total Cost as the page reads it now: the ready rows, at today's rate. */
  totalHint: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState(today);
  const busy = useRef(false);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setError(null);
        const form = new FormData(event.currentTarget);
        start(async () => {
          try {
            const result = await createProjectAction(plannedId, form);
            if (!result.ok) {
              setError(result.message);
              return;
            }
            toast(result.message);
            router.push((result.href ?? "/projects") as Route);
          } finally {
            busy.current = false;
          }
        });
      }}
      className="space-y-4"
    >
      <ul className="divide-y divide-stone-900/5 rounded-card bg-surface shadow-card">
        {rows.map((row) => (
          <Row key={row.sourceId} plannedId={plannedId} row={row} on={on} />
        ))}
      </ul>

      <div className="grid grid-cols-2 gap-3 rounded-card bg-surface p-4 shadow-card">
        <Field label="תאריך">
          <input
            name="on"
            type="date"
            value={on}
            max={today}
            onChange={(event) => setOn(event.target.value)}
            className={`${FIELD} tabular`}
          />
        </Field>
        <Field label="עלות כוללת">
          <div className="relative">
            <input
              name="totalCost"
              inputMode="decimal"
              dir="ltr"
              placeholder={totalHint}
              className={`${FIELD} tabular pl-7 text-left`}
              aria-describedby="total-cost-hint"
            />
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-stone-400">{SYMBOL[currency]}</span>
          </div>
          <span id="total-cost-hint" className="mt-1 block text-[11px] text-stone-400">
            ריק: סכום הרגליים
          </span>
        </Field>
      </div>

      {error === null ? null : (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={pending}
          className="h-10 rounded-xl bg-stone-900 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-stone-800 disabled:opacity-60"
        >
          {pending ? "יוצר…" : "צור פרויקט"}
        </button>
      </div>
    </form>
  );
}
