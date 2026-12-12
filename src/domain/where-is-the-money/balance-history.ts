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
 * - **An Account with Positions is their sum.** Its balance on a date is the sum of
 *   each Position's latest amount on or before it, and it takes no balance of its
 *   own. Before any Position has an amount, what was typed for the Account itself
 *   still reads, so the history from before its Positions is not lost.
 * - **Contributions are money put in, kept apart from the balance.** A pension's is
 *   a standing monthly deposit; any other is noted beside the update it explains —
 *   on an Account's row, or on a Position's when the Account is updated through
 *   them. A Contribution is money put in less money taken out, so it may be
 *   negative (ADR 0008).
 */

import { type Money, add, isNegative, zero } from "@/domain/money/money";
import { type CalendarDate, addMonths, compareDates, dateKey } from "@/domain/time/calendar-date";

import type { MapAccount } from "./account";
import { type MapPosition, type PositionUpdate, hasPositions, isPositionOpenOn } from "./position";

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

/** An Account's Positions and their amounts, for the Accounts that have them. */
export interface PositionHistory {
  readonly positions: readonly MapPosition[];
  readonly updates: readonly PositionUpdate[];
}

export const NO_POSITIONS: PositionHistory = { positions: [], updates: [] };

function latestOf<T extends { readonly on: CalendarDate }>(
  items: readonly T[],
  date: CalendarDate,
): T | null {
  let latest: T | null = null;
  for (const item of items) {
    if (compareDates(item.on, date) > 0) continue;
    if (latest === null || compareDates(item.on, latest.on) > 0) latest = item;
  }
  return latest;
}

/**
 * One Position's amount on a date: its latest on or before it, or null — never
 * zero — when none had been stated by then, or once it was removed.
 */
export function positionBalanceOn(
  position: MapPosition,
  updates: readonly PositionUpdate[],
  date: CalendarDate,
): DatedBalance | null {
  if (!isPositionOpenOn(position, date)) return null;
  const latest = latestOf(
    updates.filter((update) => update.positionId === position.id),
    date,
  );
  return latest === null ? null : { amount: latest.amount, on: latest.on };
}

/**
 * The sum of the Account's Positions on a date, or null when none of them had an
 * amount by then. It is dated by its *oldest* part: the Account is only as fresh
 * as the Position updated longest ago, so that is what greys it.
 */
function sumOfPositions(account: MapAccount, history: PositionHistory, date: CalendarDate): DatedBalance | null {
  let total: Money | null = null;
  let oldest: CalendarDate | null = null;
  for (const position of history.positions) {
    if (position.accountId !== account.id) continue;
    const latest = positionBalanceOn(position, history.updates, date);
    if (latest === null) continue;
    total = total === null ? latest.amount : add(total, latest.amount);
    if (oldest === null || compareDates(latest.on, oldest) < 0) oldest = latest.on;
  }
  return total === null || oldest === null ? null : { amount: total, on: oldest };
}

/**
 * The Account's balance on a date: the sum of its Positions when they have amounts
 * by then, otherwise its own latest update on or before it, or null when there is
 * none — never zero, because an Account nobody has stated a figure for is not an
 * empty one. A date after the Account closed has no balance at all.
 */
export function balanceOn(
  account: MapAccount,
  updates: readonly BalanceUpdate[],
  date: CalendarDate,
  positions: PositionHistory = NO_POSITIONS,
): DatedBalance | null {
  if (isClosedBy(account, date)) return null;

  const fromPositions = sumOfPositions(account, positions, date);
  if (fromPositions !== null) return fromPositions;

  const latest = latestOf(
    updates.filter((update) => update.accountId === account.id),
    date,
  );
  if (latest === null) return null;
  // A typed figure older than the Positions' last word was replaced by them. Once
  // every Position is removed it does not come back: the Account reads nothing
  // until a balance is typed for it again.
  const positionsLast = lastPositionDay(account, positions, date);
  if (positionsLast !== null && compareDates(latest.on, positionsLast) < 0) return null;
  return { amount: latest.amount, on: latest.on };
}

/**
 * The last day, on or before `date`, that the Account's Positions said anything:
 * an amount stated, or a Position that had amounts being removed.
 */
function lastPositionDay(account: MapAccount, history: PositionHistory, date: CalendarDate): CalendarDate | null {
  let last: CalendarDate | null = null;
  const later = (day: CalendarDate) => {
    if (compareDates(day, date) <= 0 && (last === null || compareDates(day, last) > 0)) last = day;
  };
  for (const position of history.positions) {
    if (position.accountId !== account.id) continue;
    const own = history.updates.filter((update) => update.positionId === position.id);
    for (const update of own) later(update.on);
    if (own.length > 0 && position.closedOn !== null) later(position.closedOn);
  }
  return last;
}

/**
 * Validate a typed figure and date it. The day is the caller's clock — today, on
 * the page — and is never typed. A second update on the same day replaces the
 * first, which is the storage's rule; this decides only whether the figure may be
 * recorded at all. An Account with Positions is refused: it is updated through
 * them, so that the same money is never typed twice.
 */
export function recordBalance(
  account: MapAccount,
  on: CalendarDate,
  amount: Money,
  contribution: Money | null = null,
  positions: readonly MapPosition[] = [],
): BalanceUpdate {
  if (hasPositions(account, positions)) {
    throw new BalanceUpdateRefusedError(
      `${account.name} is updated through its Positions; its balance is their sum`,
    );
  }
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
  // A Contribution is money put in less money taken out, so it may be negative: a
  // Deposit's other half lowers the עו"ש by what it moved, and a Withdrawal takes
  // money out of a fund (ADR 0008).
  if (contribution !== null && contribution.currency !== account.currency) {
    throw new BalanceUpdateRefusedError("A Contribution is in its Account's own currency");
  }
  return { accountId: account.id, on, amount, contribution };
}

// --- Contributions ----------------------------------------------------------------

/**
 * A pension's or a קרן השתלמות's standing monthly Contribution, from a date until
 * the next one for the same Account. It comes out of gross salary and is never in
 * the מאזן, so it is typed once and assumed until changed.
 *
 * It is a series of deposits, not a rate: one falls each month on the day of the
 * month the Account's first standing Contribution took effect — the 10th, if that
 * was the 10th — clamped to the month's last day when the month is shorter. A later
 * change, whatever its day, sets the amount of the deposits from it on. A range
 * counts the deposits that fell inside it, whole; a month the range only clips
 * counts its deposit if the deposit day is inside, and nothing otherwise. Zero
 * stops it.
 */
export interface StandingContribution {
  readonly accountId: string;
  readonly monthly: Money;
  readonly effectiveFrom: CalendarDate;
}

/**
 * Validate a standing monthly Contribution. Only a פנסיוני Account carries one —
 * every other Account's deposits are noted beside the update they explain. It may
 * take effect on any day the Account was open, in the past or ahead.
 */
export function recordStandingContribution(
  account: MapAccount,
  effectiveFrom: CalendarDate,
  monthly: Money,
): StandingContribution {
  if (account.bucket !== "pension") {
    throw new BalanceUpdateRefusedError(
      `${account.name} is not a pension or קרן השתלמות; its Contributions are noted beside its updates`,
    );
  }
  if (monthly.currency !== account.currency) {
    throw new BalanceUpdateRefusedError("A Contribution is in its Account's own currency");
  }
  if (isNegative(monthly)) {
    throw new BalanceUpdateRefusedError("A Contribution is money put in; it cannot be negative");
  }
  if (account.closedOn !== null) {
    throw new BalanceUpdateRefusedError(`${account.name} is closed; its Contribution can no longer change`);
  }
  if (compareDates(effectiveFrom, account.openedOn) < 0) {
    throw new BalanceUpdateRefusedError(`${account.name} was not open on ${dateKey(effectiveFrom)}`);
  }
  return { accountId: account.id, monthly, effectiveFrom };
}

function standingOf(account: MapAccount, standing: readonly StandingContribution[]): StandingContribution[] {
  return standing
    .filter((row) => row.accountId === account.id)
    .sort((left, right) => compareDates(left.effectiveFrom, right.effectiveFrom));
}

/** The standing monthly Contribution in force on a date, or null when none was set by then. */
export function standingContributionOn(
  account: MapAccount,
  standing: readonly StandingContribution[],
  date: CalendarDate,
): StandingContribution | null {
  let current: StandingContribution | null = null;
  for (const row of standingOf(account, standing)) {
    if (compareDates(row.effectiveFrom, date) <= 0) current = row;
  }
  return current;
}

/**
 * Whether a day is in the half-open range `(after, through]` — the range a change in
 * balance is measured over. A Contribution on the opening day is already inside the
 * opening balance, so it is not counted again.
 */
function within(day: CalendarDate, after: CalendarDate, through: CalendarDate): boolean {
  return compareDates(day, after) > 0 && compareDates(day, through) <= 0;
}

/**
 * The standing deposits that fell in `(after, through]`, each in full. There is one
 * deposit day per Account — the first effective date's day of the month — and each
 * month's deposit is whatever amount is in force on that day. A change on another
 * day of the month therefore changes the next deposit; it never adds a second one.
 */
function standingDepositsBetween(
  account: MapAccount,
  standing: readonly StandingContribution[],
  after: CalendarDate,
  through: CalendarDate,
): Money {
  let total = zero(account.currency);
  const first = standingOf(account, standing)[0];
  if (first === undefined) return total;
  // No deposit after the Account closed.
  const last = account.closedOn !== null && compareDates(account.closedOn, through) < 0 ? account.closedOn : through;

  for (let months = 0; ; months += 1) {
    // Counted from the first effective date each time, so a deposit on the 31st
    // falls on the 28th in February and on the 31st again in March.
    const day = addMonths(first.effectiveFrom, months);
    if (compareDates(day, last) > 0) break;
    if (!within(day, after, last)) continue;
    const inForce = standingContributionOn(account, standing, day);
    if (inForce !== null) total = add(total, inForce.monthly);
  }
  return total;
}

/**
 * Money put into the Account in `(after, through]`: every standing monthly deposit
 * that fell in it, and every Contribution noted beside an update in it. In the
 * Account's own currency.
 */
export function contributionsBetween(
  account: MapAccount,
  updates: readonly BalanceUpdate[],
  standing: readonly StandingContribution[],
  after: CalendarDate,
  through: CalendarDate,
): Money {
  let total = standingDepositsBetween(account, standing, after, through);
  for (const update of updates) {
    if (update.accountId !== account.id || update.contribution === null) continue;
    if (within(update.on, after, through)) total = add(total, update.contribution);
  }
  return total;
}

/**
 * Contributions noted on the Account's Positions in `(after, through]`, in the
 * Account's currency. A Deposit into a brokerage Account lands on the Positions it
 * bought, so this is where its Contribution is.
 *
 * Unlike an Account's own rows, a sum of Positions is dated by its *oldest* part,
 * so the range here is the two dates being compared, not the two stated figures:
 * every Position row on or before `through` is inside the closing sum, and every
 * one on or before `after` is inside the opening one.
 */
export function positionContributionsBetween(
  account: MapAccount,
  positions: PositionHistory,
  after: CalendarDate,
  through: CalendarDate,
): Money {
  const own = new Set(positions.positions.filter((p) => p.accountId === account.id).map((p) => p.id));
  let total = zero(account.currency);
  for (const update of positions.updates) {
    if (!own.has(update.positionId) || update.contribution === undefined || update.contribution === null) continue;
    if (within(update.on, after, through)) total = add(total, update.contribution);
  }
  return total;
}

/**
 * The first balance the Account has inside `(after, through]`, for an Account that
 * had none on `after` — opened since, or simply first typed since. Null when it
 * has none in the range either.
 */
export function firstBalanceWithin(
  account: MapAccount,
  updates: readonly BalanceUpdate[],
  after: CalendarDate,
  through: CalendarDate,
  positions: PositionHistory = NO_POSITIONS,
): DatedBalance | null {
  const own = new Set(positions.positions.filter((p) => p.accountId === account.id).map((p) => p.id));
  const days = [
    ...updates.filter((update) => update.accountId === account.id).map((update) => update.on),
    ...positions.updates.filter((update) => own.has(update.positionId)).map((update) => update.on),
  ]
    .filter((day) => within(day, after, through))
    .sort(compareDates);
  for (const day of days) {
    const balance = balanceOn(account, updates, day, positions);
    if (balance !== null) return { amount: balance.amount, on: day };
  }
  return null;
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
