/**
 * Savings Plan (תוכנית חיסכון) — a monthly intention with a home.
 *
 * Framework-free per ADR 0004.
 *
 * A plan is a name, an optional monthly amount, an optional target, an optional
 * number of months, and the Accounts its money goes into — one of them the default.
 * A plan without a monthly amount asks for nothing in החודש: the emergency fund
 * that is already whole is a plan of what was saved before Jubot, and nothing else. A car fund, the emergency fund and
 * the monthly brokerage deposit are all plans; one without a target simply reads
 * as "deposited so far" instead of "X of Y".
 *
 * Three rules give it its shape:
 *
 * - **A plan starts in the month it is created.** "Month 1" means something
 *   without asking anybody.
 * - **What a plan has saved is its movements, and nothing else.** Every Deposit,
 *   Withdrawal, assignment of פנוי, release and opening figure is a signed, dated
 *   movement in one Account; the plan's Earmark in an Account is their sum there,
 *   and what it has saved is the sum of its Earmarks, so a fund growing or falling
 *   never moves it.
 * - **Shekels only.** A Deposit moves money out of the עו"ש, so a plan and its
 *   Account are in the עו"ש's currency and no Deposit converts anything.
 */

import {
  type Currency,
  type Money,
  add,
  compare,
  isNegative,
  isZero,
  multiply,
  ratio,
  subtract,
  zero,
} from "@/domain/money/money";
import { type CalendarDate, compareDates, firstDayOf, monthContaining } from "@/domain/time/calendar-date";
import { type CalendarMonth, addMonths, compareMonths, monthRange, monthsBetween } from "@/domain/time/calendar-month";

/** The one currency a plan is kept in: the עו"ש's. */
export const SAVINGS_CURRENCY: Currency = "ILS";

export interface SavingsPlan {
  readonly id: string;
  readonly name: string;
  /** What goes in each month, or null for a plan that asks for no monthly Deposit. */
  readonly monthly: Money | null;
  /** What the plan is aiming at, or null for an open-ended plan. */
  readonly target: Money | null;
  /** How many months the plan runs, or null when it has no end date. */
  readonly months: number | null;
  /** The month it was created in: month 1. */
  readonly startMonth: CalendarMonth;
  /** The Accounts it deposits into: one or more funds, or one brokerage Account. */
  readonly accountIds: readonly string[];
  /** The Account a Deposit goes into unless another is picked. */
  readonly defaultAccountId: string;
  readonly archivedOn: CalendarDate | null;
  /**
   * The Planned Project this plan saves for, or null. A linked plan is tagged
   * "פרויקט" and is never withdrawn on its own: its money is spent through the
   * Project.
   */
  readonly plannedProjectId: string | null;
  /**
   * The Project it saves for once צור פרויקט made one, or null. A plan linked to a
   * Project is withdrawn again, and its Withdrawal becomes one more Funding Leg.
   */
  readonly projectId: string | null;
}

export interface SavingsPlanDefinition {
  readonly name: string;
  readonly monthly?: Money | null;
  readonly target?: Money | null;
  readonly months?: number | null;
  readonly startMonth: CalendarMonth;
  /** The default Account. */
  readonly accountId: string;
  /** Every Account the plan deposits into; the default is added when missing. */
  readonly accountIds?: readonly string[];
  readonly archivedOn?: CalendarDate | null;
  readonly plannedProjectId?: string | null;
  readonly projectId?: string | null;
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
    throw new InvalidSavingsPlanError(`${what} בשקלים: הפקדה יוצאת מהעו"ש`);
  }
  if (isNegative(amount) || isZero(amount)) throw new InvalidSavingsPlanError(`${what} גדול מאפס`);
}

export function buildSavingsPlan(id: string, definition: SavingsPlanDefinition): SavingsPlan {
  const name = definition.name.trim().replace(/\s+/g, " ");
  if (name.length === 0) throw new InvalidSavingsPlanError("לתוכנית יש שם");
  if (name.length > PLAN_NAME_MAX) {
    throw new InvalidSavingsPlanError(`שם תוכנית הוא עד ${PLAN_NAME_MAX} תווים`);
  }
  const monthly = definition.monthly ?? null;
  if (monthly !== null) positive(monthly, "הסכום החודשי");

  const target = definition.target ?? null;
  if (target !== null) positive(target, "היעד");

  const months = definition.months ?? null;
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > PLAN_MONTHS_MAX)) {
    throw new InvalidSavingsPlanError(`מספר החודשים הוא מספר שלם מ־1 עד ${PLAN_MONTHS_MAX}`);
  }
  if (definition.accountId.length === 0) throw new InvalidSavingsPlanError("לתוכנית יש קרן");
  const accountIds = [definition.accountId, ...(definition.accountIds ?? []).filter((id) => id !== definition.accountId)];
  if (new Set(accountIds).size !== accountIds.length) throw new InvalidSavingsPlanError("אותה קרן נבחרה פעמיים");
  if (accountIds.some((id) => id.length === 0)) throw new InvalidSavingsPlanError("לתוכנית יש קרן");

  return {
    id,
    name,
    monthly,
    target,
    months,
    startMonth: definition.startMonth,
    accountIds,
    defaultAccountId: definition.accountId,
    archivedOn: definition.archivedOn ?? null,
    plannedProjectId: definition.plannedProjectId ?? null,
    projectId: definition.projectId ?? null,
  };
}

export function isArchived(plan: SavingsPlan): boolean {
  return plan.archivedOn !== null;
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

function total(movements: readonly SavingsMovement[], currency: Currency): Money {
  return movements.reduce((sum, movement) => add(sum, movement.amount), zero(currency));
}

/**
 * What the plan holds: the sum of its own movements, which is the sum of its
 * Earmarks across its Accounts. Growth in a fund is not in it.
 */
export function savedSoFar(plan: SavingsPlan, movements: readonly SavingsMovement[]): Money {
  return total(ownMovements(plan, movements), SAVINGS_CURRENCY);
}

/** One Account's part of what a plan holds. */
export interface AccountShare {
  readonly accountId: string;
  readonly amount: Money;
}

/**
 * Where the plan's money sits: its Earmark in each Account, in the order the
 * Accounts were first used. An Account it holds nothing in is left out, and so is
 * one an edit removed from the plan once its Earmark is gone.
 */
export function splitByAccount(plan: SavingsPlan, movements: readonly SavingsMovement[]): readonly AccountShare[] {
  const shares = new Map<string, Money>();
  for (const movement of ownMovements(plan, movements)) {
    shares.set(movement.accountId, add(shares.get(movement.accountId) ?? zero(SAVINGS_CURRENCY), movement.amount));
  }
  return [...shares.entries()]
    .filter(([, amount]) => !isZero(amount))
    .map(([accountId, amount]) => ({ accountId, amount }));
}

/**
 * The Account a Deposit goes into unless another is picked: the one the plan's last
 * Deposit went into, while it is still one of the plan's, otherwise the default.
 */
export function depositAccountOf(plan: SavingsPlan, movements: readonly SavingsMovement[]): string {
  const deposits = ownMovements(plan, movements).filter((movement) => movement.kind === "deposit");
  let last: SavingsMovement | null = null;
  for (const movement of deposits) {
    if (last === null || compareDates(movement.on, last.on) >= 0) last = movement;
  }
  return last !== null && plan.accountIds.includes(last.accountId) ? last.accountId : plan.defaultAccountId;
}

/** Which month of the plan a date falls in: 1 in the month it was created. */
export function monthNumber(plan: SavingsPlan, today: CalendarDate): number {
  return monthsBetween(plan.startMonth, monthContaining(today)) + 1;
}

/** The plan's last month, or null when it has no period. */
export function lastMonthOf(plan: SavingsPlan): CalendarMonth | null {
  return plan.months === null ? null : addMonths(plan.startMonth, plan.months - 1);
}

// --- lifecycle -------------------------------------------------------------------------

/**
 * - **active:** still asking for money in החודש.
 * - **completed (הושלם):** its target is reached, or — for a plan without a target —
 *   its last month has passed. Whichever comes first.
 * - **ended_short (הסתיים):** its last month has passed short of its target.
 * - **archived:** withdrawn; it is history.
 *
 * A plan is still active *in* its last month, so that month's Deposit can be made;
 * its period has ended once the month after it begins.
 */
export type PlanStatus = "active" | "completed" | "ended_short" | "archived";

function periodOver(plan: SavingsPlan, today: CalendarDate): boolean {
  const last = lastMonthOf(plan);
  return last !== null && compareMonths(monthContaining(today), last) > 0;
}

export function planStatus(plan: SavingsPlan, movements: readonly SavingsMovement[], today: CalendarDate): PlanStatus {
  if (isArchived(plan)) return "archived";
  const saved = savedSoFar(plan, movements);
  if (plan.target !== null && compare(saved, plan.target) >= 0) return "completed";
  if (periodOver(plan, today)) return plan.target === null ? "completed" : "ended_short";
  return "active";
}

/**
 * How far behind its monthly pace a plan with a period and a monthly amount is, or
 * null for a plan without them. The pace is the monthly amount for every month already over, and for
 * this month too once something was put in it — so the 1st of a month never reads
 * as behind, and a skipped month stays visible after the next one is paid. What
 * counts is what the plan holds beyond its opening figure.
 */
export function paceShortfall(plan: SavingsPlan, movements: readonly SavingsMovement[], today: CalendarDate): Money | null {
  if (plan.months === null || plan.monthly === null) return null;
  const month = monthContaining(today);
  const own = ownMovements(plan, movements);
  const paidThisMonth = own.some(
    (movement) => movement.kind !== "opening" && compareMonths(monthContaining(movement.on), month) === 0,
  );
  const over = Math.max(0, monthNumber(plan, today) - 1);
  const due = Math.min(plan.months, over + (paidThisMonth ? 1 : 0));
  const expected = multiply(plan.monthly, due);
  const held = total(
    own.filter((movement) => movement.kind !== "opening"),
    SAVINGS_CURRENCY,
  );
  const short = subtract(expected, held);
  return isNegative(short) ? zero(SAVINGS_CURRENCY) : short;
}

// --- creating, editing, extending ----------------------------------------------------

export interface NewPlan {
  readonly plan: SavingsPlan;
  /** The opening figures, one per fund: counted, never moving a balance. */
  readonly movements: readonly SavingsMovement[];
}

/** Money already saved for the plan before Jubot, and the fund it sits in. */
export interface OpeningFigure {
  readonly id: string;
  readonly accountId: string;
  readonly amount: Money;
}

/**
 * A new plan, starting this month — or, for a plan without a target, in a month
 * already past. An opening figure is money saved before Jubot, in the fund it sits
 * in: it counts toward the plan from its first month and moves no balance. Each
 * fund named by an opening figure becomes one of the plan's Accounts, beside the
 * default one its Deposits go into.
 */
export function createSavingsPlan(
  id: string,
  definition: SavingsPlanDefinition,
  today: CalendarDate,
  openings: readonly OpeningFigure[] = [],
): NewPlan {
  const given = openings.filter((opening) => !isZero(opening.amount));
  for (const opening of given) positive(opening.amount, "הסכום שכבר נחסך");
  const funds = given.map((opening) => opening.accountId);
  if (new Set(funds).size !== funds.length) throw new InvalidSavingsPlanError("כל קרן מופיעה פעם אחת בכבר נחסך");
  const plan = buildSavingsPlan(id, {
    ...definition,
    accountIds: [...(definition.accountIds ?? []), ...funds.filter((fund) => !(definition.accountIds ?? []).includes(fund))],
  });
  const thisMonth = monthContaining(today);
  const start = compareMonths(plan.startMonth, thisMonth);
  if (start > 0) throw new InvalidSavingsPlanError("תוכנית אינה מתחילה בחודש שעוד לא הגיע");
  if (start < 0 && plan.target !== null) {
    throw new InvalidSavingsPlanError("רק תוכנית בלי יעד יכולה להתחיל בחודש שכבר עבר");
  }
  return {
    plan,
    movements: given.map((opening) => ({
      id: opening.id,
      planId: plan.id,
      kind: "opening",
      accountId: opening.accountId,
      on: firstDayOf(plan.startMonth),
      amount: opening.amount,
    })),
  };
}

/** What may change on a plan: everything but when it started. */
export interface PlanEdit {
  readonly name: string;
  readonly monthly: Money | null;
  readonly target: Money | null;
  readonly months: number | null;
  readonly accountIds: readonly string[];
  readonly defaultAccountId: string;
}

/**
 * Edit a plan. Its movements are never touched: what it saved stays exactly as
 * recorded. An Account the plan still holds money in cannot be removed from it — the
 * money would be nobody's — so it is withdrawn or emptied first.
 */
export function editSavingsPlan(plan: SavingsPlan, edit: PlanEdit, movements: readonly SavingsMovement[]): SavingsPlan {
  if (isArchived(plan)) throw new InvalidSavingsPlanError("תוכנית שנמשכה אינה נערכת");
  if (!edit.accountIds.includes(edit.defaultAccountId)) {
    throw new InvalidSavingsPlanError("קרן ברירת המחדל היא אחת מקרנות התוכנית");
  }
  const held = splitByAccount(plan, movements).filter((share) => !edit.accountIds.includes(share.accountId));
  if (held.length > 0) {
    throw new InvalidSavingsPlanError("קרן שהתוכנית מחזיקה בה כסף נשארת מקרנות התוכנית; מושכים או מעבירים את הכסף קודם");
  }
  return buildSavingsPlan(plan.id, {
    name: edit.name,
    monthly: edit.monthly,
    target: edit.target,
    months: edit.months,
    startMonth: plan.startMonth,
    accountId: edit.defaultAccountId,
    accountIds: edit.accountIds,
    archivedOn: null,
    plannedProjectId: plan.plannedProjectId,
    projectId: plan.projectId,
  });
}

/**
 * Extend a plan with a period by `extra` months from now: a plan whose period ended
 * runs again from this month, one still running gets `extra` more months.
 */
export function extendSavingsPlan(plan: SavingsPlan, extra: number, today: CalendarDate): SavingsPlan {
  if (plan.months === null) throw new InvalidSavingsPlanError("לתוכנית בלי מספר חודשים אין מה להאריך");
  if (!Number.isInteger(extra) || extra < 1) throw new InvalidSavingsPlanError("מאריכים בחודש אחד לפחות");
  const over = Math.max(plan.months, monthNumber(plan, today) - 1);
  return buildSavingsPlan(plan.id, {
    name: plan.name,
    monthly: plan.monthly,
    target: plan.target,
    months: over + extra,
    startMonth: plan.startMonth,
    accountId: plan.defaultAccountId,
    accountIds: plan.accountIds,
    archivedOn: plan.archivedOn,
    plannedProjectId: plan.plannedProjectId,
    projectId: plan.projectId,
  });
}

// --- the card -------------------------------------------------------------------------

/** One month's end on a plan's cumulative line. */
export interface CumulativePoint {
  readonly month: CalendarMonth;
  readonly total: Money;
}

interface CardCommon {
  readonly saved: Money;
  readonly month: number;
  /** The plan's length, or null for a plan without a period, which reads "חודש 4" alone. */
  readonly of: number | null;
  readonly status: PlanStatus;
  /** Behind its monthly pace by this much, while active; null when on pace or without a period. */
  readonly behind: Money | null;
  /** "50,000 מגדל · 40,000 הראל". */
  readonly split: readonly AccountShare[];
  /** What its Withdrawals took out: what a withdrawn plan's card reads. */
  readonly withdrawn: Money;
}

/**
 * A plan's card, in one of its two forms.
 *
 * - **With a target:** "90,000 / 120,000 · חודש 4 מתוך 6" and a bar; ended short,
 *   "הסתיים · 100,000 מתוך 120,000".
 * - **Without one:** "הופקדו 140,000 מאז 1.25" and a small cumulative line.
 */
export type PlanCard =
  | (CardCommon & {
      readonly kind: "target";
      readonly target: Money;
      /** saved ÷ target, capped at 1 for the bar. */
      readonly progress: number;
    })
  | (CardCommon & {
      readonly kind: "open";
      readonly since: CalendarMonth;
      readonly series: readonly CumulativePoint[];
    });

/**
 * The cumulative saved amount at the end of each month from the plan's first month
 * to the month of `today`. A movement dated before the plan's first month is inside
 * the first point.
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
    total: total(
      own.filter((movement) => compareMonths(monthContaining(movement.on), month) <= 0),
      SAVINGS_CURRENCY,
    ),
  }));
}

export function planCard(plan: SavingsPlan, movements: readonly SavingsMovement[], today: CalendarDate): PlanCard {
  const saved = savedSoFar(plan, movements);
  const status = planStatus(plan, movements, today);
  const shortfall = status === "active" ? paceShortfall(plan, movements, today) : null;
  const common: CardCommon = {
    saved,
    month: monthNumber(plan, today),
    of: plan.months,
    status,
    behind: shortfall === null || isZero(shortfall) ? null : shortfall,
    split: splitByAccount(plan, movements),
    // Subtracted from nought rather than negated, so nothing withdrawn reads 0, not −0.
    withdrawn: subtract(
      zero(SAVINGS_CURRENCY),
      total(
        ownMovements(plan, movements).filter((movement) => movement.kind === "withdrawal"),
        SAVINGS_CURRENCY,
      ),
    ),
  };
  if (plan.target !== null) {
    const share = ratio(saved, plan.target) ?? 0;
    return { ...common, kind: "target", target: plan.target, progress: Math.max(0, Math.min(1, share)) };
  }
  return { ...common, kind: "open", since: plan.startMonth, series: cumulativeSeries(plan, movements, today) };
}
