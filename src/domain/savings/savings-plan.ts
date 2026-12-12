/**
 * Savings Plan (תוכנית חיסכון) — a monthly intention with a home.
 *
 * Framework-free per ADR 0004.
 *
 * A plan is a name, a monthly amount, an optional target, an optional number of
 * months, and the Account its money goes into. A car fund, the emergency fund and
 * the monthly brokerage deposit are all plans; one without a target simply reads
 * as "deposited so far" instead of "X of Y".
 *
 * Three rules give it its shape:
 *
 * - **A plan starts in the month it is created.** "Month 1" means something
 *   without asking anybody.
 * - **What a plan has saved is its movements, and nothing else.** Every Deposit is
 *   a signed, dated movement; the plan's saved amount is their sum, so a fund
 *   growing or falling never moves it.
 * - **Shekels only.** A Deposit moves money out of the עו"ש, so a plan and its
 *   Account are in the עו"ש's currency and no Deposit converts anything.
 */

import { type Currency, type Money, add, isNegative, isZero, ratio, zero } from "@/domain/money/money";
import { type CalendarDate, monthContaining } from "@/domain/time/calendar-date";
import { type CalendarMonth, compareMonths, monthRange, monthsBetween } from "@/domain/time/calendar-month";

/** The one currency a plan is kept in: the עו"ש's. */
export const SAVINGS_CURRENCY: Currency = "ILS";

export interface SavingsPlan {
  readonly id: string;
  readonly name: string;
  /** What goes in each month. */
  readonly monthly: Money;
  /** What the plan is aiming at, or null for an open-ended plan. */
  readonly target: Money | null;
  /** How many months the plan runs, or null when it has no end date. */
  readonly months: number | null;
  /** The month it was created in: month 1. */
  readonly startMonth: CalendarMonth;
  /** The Accounts it deposits into. Phase 40 plans have exactly one. */
  readonly accountIds: readonly string[];
  /** The Account a Deposit goes into unless another is picked. */
  readonly defaultAccountId: string;
  readonly archivedOn: CalendarDate | null;
}

export interface SavingsPlanDefinition {
  readonly name: string;
  readonly monthly: Money;
  readonly target?: Money | null;
  readonly months?: number | null;
  readonly startMonth: CalendarMonth;
  readonly accountId: string;
  readonly archivedOn?: CalendarDate | null;
}

export class InvalidSavingsPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSavingsPlanError";
  }
}

export const PLAN_NAME_MAX = 60;
/** Ten years. A longer "period" is an open-ended plan with a number on it. */
export const PLAN_MONTHS_MAX = 120;

function positive(amount: Money, what: string): void {
  if (amount.currency !== SAVINGS_CURRENCY) {
    throw new InvalidSavingsPlanError(`${what} is in shekels: a Deposit moves money out of the עו"ש`);
  }
  if (isNegative(amount) || isZero(amount)) throw new InvalidSavingsPlanError(`${what} must be greater than zero`);
}

export function buildSavingsPlan(id: string, definition: SavingsPlanDefinition): SavingsPlan {
  const name = definition.name.trim().replace(/\s+/g, " ");
  if (name.length === 0) throw new InvalidSavingsPlanError("A plan needs a name");
  if (name.length > PLAN_NAME_MAX) {
    throw new InvalidSavingsPlanError(`A plan name cannot exceed ${PLAN_NAME_MAX} characters`);
  }
  positive(definition.monthly, "The monthly amount");

  const target = definition.target ?? null;
  if (target !== null) positive(target, "The target");

  const months = definition.months ?? null;
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > PLAN_MONTHS_MAX)) {
    throw new InvalidSavingsPlanError(`The number of months is a whole number from 1 to ${PLAN_MONTHS_MAX}`);
  }
  if (definition.accountId.length === 0) throw new InvalidSavingsPlanError("A plan deposits into an Account");

  return {
    id,
    name,
    monthly: definition.monthly,
    target,
    months,
    startMonth: definition.startMonth,
    accountIds: [definition.accountId],
    defaultAccountId: definition.accountId,
    archivedOn: definition.archivedOn ?? null,
  };
}

export function isActivePlan(plan: SavingsPlan): boolean {
  return plan.archivedOn === null;
}

// --- movements -----------------------------------------------------------------------

/**
 * What can happen to a plan's money in one Account. Only a Deposit and a Withdrawal
 * move a balance; an assignment of פנוי, a release and an opening figure only move
 * what the plan counts.
 */
export type MovementKind = "deposit" | "withdrawal" | "assignment" | "release" | "opening";

export const MOVEMENT_KINDS: readonly MovementKind[] = ["deposit", "withdrawal", "assignment", "release", "opening"];

export function isMovementKind(value: unknown): value is MovementKind {
  return typeof value === "string" && (MOVEMENT_KINDS as readonly string[]).includes(value);
}

/** One signed, dated movement of one plan's money in one Account. */
export interface SavingsMovement {
  readonly id: string;
  readonly planId: string;
  readonly kind: MovementKind;
  readonly accountId: string;
  readonly on: CalendarDate;
  /** Positive into the plan, negative out of it. */
  readonly amount: Money;
}

function ownMovements(plan: SavingsPlan, movements: readonly SavingsMovement[]): SavingsMovement[] {
  return movements.filter((movement) => movement.planId === plan.id);
}

/** What the plan holds: the sum of its own movements. Growth in a fund is not in it. */
export function savedSoFar(plan: SavingsPlan, movements: readonly SavingsMovement[]): Money {
  return ownMovements(plan, movements).reduce((total, movement) => add(total, movement.amount), zero(plan.monthly.currency));
}

/** Which month of the plan a date falls in: 1 in the month it was created. */
export function monthNumber(plan: SavingsPlan, today: CalendarDate): number {
  return monthsBetween(plan.startMonth, monthContaining(today)) + 1;
}

// --- the card -------------------------------------------------------------------------

/** One month's end on a plan's cumulative line. */
export interface CumulativePoint {
  readonly month: CalendarMonth;
  readonly total: Money;
}

/**
 * A plan's card, in one of its two forms.
 *
 * - **With a target:** "90,000 / 120,000 · חודש 4 מתוך 6" and a bar.
 * - **Without one:** "הופקדו 140,000 מאז 1.25" and a small cumulative line.
 *
 * `month` and `of` are the plan's month and its length; `of` is null for a plan
 * without a period, which reads "חודש 4" alone.
 */
export type PlanCard =
  | {
      readonly kind: "target";
      readonly saved: Money;
      readonly target: Money;
      /** saved ÷ target, capped at 1 for the bar. */
      readonly progress: number;
      readonly month: number;
      readonly of: number | null;
    }
  | {
      readonly kind: "open";
      readonly saved: Money;
      readonly since: CalendarMonth;
      readonly series: readonly CumulativePoint[];
      readonly month: number;
      readonly of: number | null;
    };

/**
 * The cumulative saved amount at the end of each month from the plan's first month
 * to the month of `today`. A movement dated before the plan's first month — an
 * opening figure — is inside the first point.
 */
export function cumulativeSeries(
  plan: SavingsPlan,
  movements: readonly SavingsMovement[],
  today: CalendarDate,
): readonly CumulativePoint[] {
  const own = ownMovements(plan, movements);
  const last = monthContaining(today);
  if (compareMonths(last, plan.startMonth) < 0) return [];
  return monthRange(plan.startMonth, last).map((month) => ({
    month,
    total: own
      .filter((movement) => compareMonths(monthContaining(movement.on), month) <= 0)
      .reduce((total, movement) => add(total, movement.amount), zero(plan.monthly.currency)),
  }));
}

export function planCard(plan: SavingsPlan, movements: readonly SavingsMovement[], today: CalendarDate): PlanCard {
  const saved = savedSoFar(plan, movements);
  const month = monthNumber(plan, today);
  if (plan.target !== null) {
    const share = ratio(saved, plan.target) ?? 0;
    return {
      kind: "target",
      saved,
      target: plan.target,
      progress: Math.max(0, Math.min(1, share)),
      month,
      of: plan.months,
    };
  }
  return { kind: "open", saved, since: plan.startMonth, series: cumulativeSeries(plan, movements, today), month, of: plan.months };
}
