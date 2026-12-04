/**
 * Balance History — the dated record beneath מיפוי (ADR 0007).
 *
 * Framework-free per ADR 0004.
 *
 * The household never sees this. They type over a balance; every figure they type
 * is kept with the day it was typed, one per Account per day, and that record is
 * what later answers "are we on course". Three rules give it its shape:
 *
 * - **The balance on a date is the latest update on or before it.** Nothing is
 *   interpolated between two updates and nothing is extrapolated past the last.
 * - **A closed Account has no balance after it closed.** The record before stays.
 * - **An old figure looks old.** Every balance carries the day it was stated, and
 *   one 90 days old or more is stale.
 */

import { type Money, isNegative } from "@/domain/money/money";
import { type CalendarDate, compareDates, dateKey } from "@/domain/time/calendar-date";

import type { MapAccount } from "./account";

/** One typed figure. `contribution` is how much of it was money put in, when noted. */
export interface BalanceUpdate {
  readonly accountId: string;
  readonly on: CalendarDate;
  readonly amount: Money;
  readonly contribution: Money | null;
}

/** A balance together with the day it was stated. */
export interface DatedBalance {
  readonly amount: Money;
  readonly on: CalendarDate;
}

export class BalanceUpdateRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BalanceUpdateRefusedError";
  }
}

function isClosedBy(account: MapAccount, date: CalendarDate): boolean {
  return account.closedOn !== null && compareDates(date, account.closedOn) > 0;
}

/**
 * The Account's balance on a date: its latest update on or before it, or null when
 * there is none — never zero, because an Account nobody has stated a figure for is
 * not an empty one. A date after the Account closed has no balance at all.
 */
export function balanceOn(
  account: MapAccount,
  updates: readonly BalanceUpdate[],
  date: CalendarDate,
): DatedBalance | null {
  if (isClosedBy(account, date)) return null;

  let latest: BalanceUpdate | null = null;
  for (const update of updates) {
    if (update.accountId !== account.id) continue;
    if (compareDates(update.on, date) > 0) continue;
    if (latest === null || compareDates(update.on, latest.on) > 0) latest = update;
  }
  return latest === null ? null : { amount: latest.amount, on: latest.on };
}

/**
 * Validate a typed figure and date it. The day is the caller's clock — today, on
 * the page — and is never typed. A second update on the same day replaces the
 * first, which is the storage's rule; this decides only whether the figure may be
 * recorded at all.
 */
export function recordBalance(
  account: MapAccount,
  on: CalendarDate,
  amount: Money,
  contribution: Money | null = null,
): BalanceUpdate {
  if (amount.currency !== account.currency) {
    throw new BalanceUpdateRefusedError(
      `${account.name} is held in ${account.currency}; a balance in ${amount.currency} cannot be recorded against it`,
    );
  }
  if (account.closedOn !== null) {
    throw new BalanceUpdateRefusedError(`${account.name} is closed; its balance can no longer change`);
  }
  if (compareDates(on, account.openedOn) < 0) {
    throw new BalanceUpdateRefusedError(`${account.name} was not open on ${dateKey(on)}`);
  }
  if (contribution !== null) {
    if (contribution.currency !== account.currency) {
      throw new BalanceUpdateRefusedError("A Contribution is in its Account's own currency");
    }
    if (isNegative(contribution)) {
      throw new BalanceUpdateRefusedError("A Contribution is money put in; it cannot be negative");
    }
  }
  return { accountId: account.id, on, amount, contribution };
}

// --- staleness ----------------------------------------------------------------

/** A balance this many days old or more is greyed. */
export const STALE_AFTER_DAYS = 90;

function dayNumber(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day) / 86_400_000;
}

/** Whole days from one date to another; negative when `to` is earlier. */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round(dayNumber(to) - dayNumber(from));
}

export interface Staleness {
  /** Whole days since the figure was stated. */
  readonly days: number;
  readonly stale: boolean;
}

export function stalenessOf(statedOn: CalendarDate, today: CalendarDate): Staleness {
  const days = Math.max(0, daysBetween(statedOn, today));
  return { days, stale: days >= STALE_AFTER_DAYS };
}

/** How long ago, in the words a line shows: `היום`, `לפני 3 ימים`, `לפני חודשיים`. */
export function agoLabel(days: number): string {
  if (days <= 0) return "היום";
  if (days === 1) return "אתמול";
  if (days === 2) return "לפני יומיים";
  if (days < 30) return `לפני ${days} ימים`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    if (months === 1) return "לפני חודש";
    if (months === 2) return "לפני חודשיים";
    return `לפני ${months} חודשים`;
  }
  const years = Math.floor(days / 365);
  if (years === 1) return "לפני שנה";
  if (years === 2) return "לפני שנתיים";
  return `לפני ${years} שנים`;
}
