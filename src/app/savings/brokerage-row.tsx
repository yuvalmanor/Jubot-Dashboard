"use client";

import { useState } from "react";

import { type Money, format, money, parseMoneyInput, sum } from "@/domain/money/money";

/**
 * A brokerage row of החודש, opened: one field per Position, empty, with last
 * month's amount in grey, and the typed total against the plan's monthly amount.
 * The fields belong to the deposits form around it; this only adds them up as
 * they are typed.
 */
export function BrokerageFields({
  planId,
  monthly,
  positions,
  disabled,
}: {
  planId: string;
  /** The plan's monthly amount, in minor units, or null for a plan without one. */
  monthly: number | null;
  positions: readonly { id: string; name: string; balance: string | null; hint: string | null }[];
  disabled: boolean;
}) {
  const [typed, setTyped] = useState<Record<string, string>>({});

  const amounts: Money[] = [];
  let unreadable = false;
  for (const text of Object.values(typed)) {
    try {
      const amount = parseMoneyInput(text, "ILS");
      if (amount !== null) amounts.push(amount);
    } catch {
      unreadable = true;
    }
  }
  const total = sum(amounts, "ILS");
  const type = (key: string) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setTyped((current) => ({ ...current, [key]: event.target.value }));

  return (
    <div className="mt-3 space-y-2">
      <ul className="space-y-1.5">
        {positions.map((position) => (
          <li key={position.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-sm text-stone-700">
              <bdi>{position.name}</bdi>
              {position.balance === null ? null : (
                <span className="tabular mr-2 text-xs text-stone-400">
                  <bdi>{position.balance}</bdi>
                </span>
              )}
            </span>
            <input
              name={`position:${planId}:${position.id}`}
              inputMode="decimal"
              placeholder={position.hint ?? ""}
              aria-label={`הפקדה ל${position.name}`}
              disabled={disabled}
              onChange={type(position.id)}
              className="tabular w-32 rounded-md border border-stone-300 px-2 py-1 text-left text-sm placeholder:text-stone-300 disabled:bg-stone-100"
            />
          </li>
        ))}
        <li className="flex flex-wrap items-center justify-between gap-2">
          <input
            name={`new-name:${planId}`}
            placeholder="+ קרן מחקה"
            aria-label="שם קרן מחקה חדשה"
            disabled={disabled}
            className="w-40 rounded-md border border-dashed border-stone-300 px-2 py-1 text-sm disabled:bg-stone-100"
          />
          <input
            name={`new-amount:${planId}`}
            inputMode="decimal"
            aria-label="הפקדה לקרן המחקה החדשה"
            disabled={disabled}
            onChange={type("new")}
            className="tabular w-32 rounded-md border border-dashed border-stone-300 px-2 py-1 text-left text-sm disabled:bg-stone-100"
          />
        </li>
      </ul>
      <p className="tabular text-sm text-stone-600">
        {unreadable ? (
          <span className="text-red-700">סכום לא תקין</span>
        ) : (
          <>
            <bdi className="font-medium text-stone-900">{format(total, { withMinorUnits: false })}</bdi>
            {monthly === null ? null : (
              <>
                {" "}
                מתוך <bdi>{format(money(monthly, "ILS"), { withMinorUnits: false })}</bdi>
              </>
            )}
          </>
        )}
      </p>
    </div>
  );
}
