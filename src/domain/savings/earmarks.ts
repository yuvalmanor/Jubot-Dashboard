/**
 * Earmarks (ייעוד) — what the money inside one fund is promised to.
 *
 * Framework-free per ADR 0004.
 *
 * A Savings Plan's Earmark in a fund is the sum of its movements there: Deposits
 * in, Withdrawals out, assignments of פנוי, releases and an opening figure. It is
 * derived, never typed. A fund reads as one bar split into its Earmarks, plus what
 * is left over:
 *
 * - **פנוי** — the balance less the Earmarks, when that is positive. Interest and
 *   growth land here, never spread across the Earmarks, so a plan's "saved" moves
 *   only with its own movements.
 * - **חסר** — the shortfall, when the balance fell below the Earmarks. An
 *   underfunded fund is shown as such, never hidden by a proportional split.
 *
 * Neither is stored. An Account with Positions is not split into Earmarks: a
 * brokerage Account moves with the market, and would read חסר on every dip.
 *
 * A Planned Project holds an Earmark too: a fund-withdrawal Funding Source is the
 * Project's claim on that fund, so the money it will draw no longer reads as פנוי.
 * It is the source's amount, never derived from movements.
 */

import { type Money, add, compare, isNegative, isZero, negate, subtract, zero } from "@/domain/money/money";
import type { CalendarDate } from "@/domain/time/calendar-date";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { type BalanceUpdate, type PositionHistory, balanceOn } from "@/domain/where-is-the-money/balance-history";
import { positionsOf } from "@/domain/where-is-the-money/position";

import type { SavingsMovement, SavingsPlan } from "./savings-plan";

export class EarmarkRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EarmarkRefusedError";
  }
}

/** Who an Earmark belongs to: a Savings Plan, or a Planned Project. */
export type EarmarkOwner = "plan" | "planned_project";

/** One owner's claim on a fund. */
export interface Earmark {
  readonly owner: EarmarkOwner;
  /** The plan's or the Planned Project's id. */
  readonly ownerId: string;
  readonly amount: Money;
}

/** A Planned Project's claim on one fund: its fund-withdrawal source's amount. */
export interface ProjectEarmark {
  readonly plannedProjectId: string;
  readonly accountId: string;
  readonly amount: Money;
}

/**
 * Every Earmark in one Account: each plan's, in the order the plans first moved
 * money there, then each Planned Project's. An owner that holds nothing there is
 * left out.
 */
export function earmarksIn(
  accountId: string,
  movements: readonly SavingsMovement[],
  projectEarmarks: readonly ProjectEarmark[] = [],
): readonly Earmark[] {
  const byPlan = new Map<string, Money>();
  for (const movement of movements) {
    if (movement.accountId !== accountId) continue;
    const before = byPlan.get(movement.planId);
    byPlan.set(movement.planId, before === undefined ? movement.amount : add(before, movement.amount));
  }
  const byProject = new Map<string, Money>();
  for (const earmark of projectEarmarks) {
    if (earmark.accountId !== accountId) continue;
    const before = byProject.get(earmark.plannedProjectId);
    byProject.set(earmark.plannedProjectId, before === undefined ? earmark.amount : add(before, earmark.amount));
  }
  const of = (owner: EarmarkOwner) => ([ownerId, amount]: [string, Money]): Earmark => ({ owner, ownerId, amount });
  return [
    ...[...byPlan.entries()].filter(([, amount]) => !isZero(amount)).map(of("plan")),
    ...[...byProject.entries()].filter(([, amount]) => !isZero(amount)).map(of("planned_project")),
  ];
}

/** One plan's Earmark in one Account: nothing when it holds nothing there. */
export function earmarkOf(planId: string, accountId: string, movements: readonly SavingsMovement[]): Money | null {
  return (
    earmarksIn(accountId, movements).find((earmark) => earmark.owner === "plan" && earmark.ownerId === planId)?.amount ?? null
  );
}

/** A fund as one bar: its Earmarks, then פנוי or חסר. */
export interface FundBreakdown {
  readonly balance: Money;
  readonly earmarks: readonly Earmark[];
  /** What the Earmarks add up to. */
  readonly earmarked: Money;
  /** פנוי: what no plan claims. Zero when the fund is short. */
  readonly free: Money;
  /** חסר: how far the balance fell below the Earmarks. Zero when it did not. */
  readonly missing: Money;
}

export function fundBreakdown(balance: Money, earmarks: readonly Earmark[]): FundBreakdown {
  const earmarked = earmarks.reduce((total, earmark) => add(total, earmark.amount), zero(balance.currency));
  const left = subtract(balance, earmarked);
  return isNegative(left)
    ? { balance, earmarks, earmarked, free: zero(balance.currency), missing: negate(left) }
    : { balance, earmarks, earmarked, free: left, missing: zero(balance.currency) };
}

/**
 * Assign some of a fund's פנוי to a plan: an assignment movement that grows the
 * plan's Earmark and moves no balance. More than is פנוי is refused, and so is a
 * fund that is not one of the plan's.
 */
export function assignFree(
  request: {
    readonly id: string;
    readonly plan: SavingsPlan;
    readonly accountId: string;
    readonly amount: Money;
    readonly on: CalendarDate;
  },
  breakdown: FundBreakdown,
): SavingsMovement {
  const { plan, accountId, amount } = request;
  if (plan.archivedOn !== null) throw new EarmarkRefusedError(`${plan.name} נמשכה ואינה מקבלת עוד כסף`);
  if (!plan.accountIds.includes(accountId)) throw new EarmarkRefusedError(`הקרן אינה אחת מהקרנות של ${plan.name}`);
  if (amount.currency !== breakdown.balance.currency) throw new EarmarkRefusedError("הסכום הוא במטבע הקרן");
  if (isNegative(amount) || isZero(amount)) throw new EarmarkRefusedError("יש להקליד סכום גדול מאפס");
  if (compare(amount, breakdown.free) > 0) {
    throw new EarmarkRefusedError("אי אפשר לייעד יותר מהפנוי בקרן");
  }
  return { id: request.id, planId: plan.id, kind: "assignment", accountId, on: request.on, amount };
}

/** One fund and its bar. */
export interface EarmarkedFund {
  readonly account: MapAccount;
  readonly breakdown: FundBreakdown;
}

/**
 * Every fund a plan — running or withdrawn — deposits into or holds money in, or a
 * Planned Project draws from, with its bar: "לפי קרן" on חסכונות, and the bar under a fund opened on מיפוי. A fund a
 * withdrawn plan used stays, so what its Withdrawal left behind shows as פנוי. An
 * Account updated through Positions is left out: it is not split into Earmarks. A
 * fund with no balance stated reads as nought, so what is earmarked in it reads as
 * חסר.
 */
export function earmarkedFunds(input: {
  readonly accounts: readonly MapAccount[];
  readonly updates: readonly BalanceUpdate[];
  readonly positions: PositionHistory;
  readonly plans: readonly SavingsPlan[];
  readonly movements: readonly SavingsMovement[];
  /** The Planned Projects' claims: their fund-withdrawal sources. */
  readonly projectEarmarks?: readonly ProjectEarmark[];
  readonly today: CalendarDate;
}): readonly EarmarkedFund[] {
  const named = new Set(input.plans.flatMap((plan) => plan.accountIds));
  return input.accounts.flatMap((account) => {
    if (positionsOf(input.positions.positions, account.id).length > 0) return [];
    const earmarks = earmarksIn(account.id, input.movements, input.projectEarmarks);
    if (earmarks.length === 0 && (!named.has(account.id) || account.closedOn !== null)) return [];
    const balance = balanceOn(account, input.updates, input.today, input.positions)?.amount ?? zero(account.currency);
    return [{ account, breakdown: fundBreakdown(balance, earmarks) }];
  });
}
