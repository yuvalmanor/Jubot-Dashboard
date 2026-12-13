/**
 * החודש — the monthly ritual, as one reading.
 *
 * Framework-free per ADR 0004.
 *
 * Two steps: the עו"ש first, then one row per active plan. Above them, three
 * figures: what the מאזן says was saved this month, what is planned, and what will
 * be left in the עו"ש once the rest of the plan is deposited. Nothing here is
 * stored; every figure is read off the plans, their movements and the dated
 * balances on each read.
 */

import { type Money, add, subtract, zero } from "@/domain/money/money";
import type { MonthCompleteness } from "@/domain/ledger/ledger";
import { type CalendarDate, compareDates, monthContaining } from "@/domain/time/calendar-date";
import { type CalendarMonth, addMonths, monthsEqual } from "@/domain/time/calendar-month";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { type DatedBalance, type PositionHistory, balanceOn, positionBalanceOn } from "@/domain/where-is-the-money/balance-history";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { type MapPosition, positionsOf } from "@/domain/where-is-the-money/position";

import { type RecordedDeposit, sourceUpdatedThisMonth } from "./deposit";
import {
  type PlanStatus,
  type SavingsMovement,
  type SavingsPlan,
  SAVINGS_CURRENCY,
  depositAccountOf,
  planStatus,
} from "./savings-plan";

/** The עו"ש step. */
export interface SourceStep {
  readonly account: MapAccount;
  readonly balance: DatedBalance | null;
  /** Whether a balance dated this month exists — the gate on every Deposit. */
  readonly updatedThisMonth: boolean;
}

/** One Position on a brokerage row. */
export interface PositionField {
  readonly position: MapPosition;
  /** Its amount today, or null when none was ever typed. */
  readonly balance: Money | null;
  /** What this plan put into it last month: the grey hint. */
  readonly lastMonth: Money | null;
}

export interface MonthRow {
  readonly plan: SavingsPlan;
  /** Whether the plan still asks for money; a finished one stays only to show this month's Deposits. */
  readonly status: PlanStatus;
  /** The Account the Deposit goes into unless another is picked: the last one used. */
  readonly account: MapAccount | null;
  /** The funds the Deposit may go into, when the plan has more than one. */
  readonly funds: readonly MapAccount[];
  /** A brokerage row opens into one field per Position. */
  readonly brokerage: boolean;
  readonly positions: readonly PositionField[];
  /** The prefilled amount: the plan's monthly amount. */
  readonly defaultAmount: Money;
  /** This month's Deposits, oldest first. A row with any reads as confirmed. */
  readonly deposits: readonly RecordedDeposit[];
  readonly deposited: Money;
}

/** נחסך לפי המאזן, or why there is no figure yet. */
export type MonthSaving =
  | { readonly kind: "complete"; readonly amount: Money }
  | { readonly kind: "incomplete"; readonly completeness: Exclude<MonthCompleteness, "complete"> };

export interface TheMonth {
  readonly month: CalendarMonth;
  /** Null until the household says which Account is the עו"ש. */
  readonly source: SourceStep | null;
  readonly rows: readonly MonthRow[];
  /** מתוכנן: every active plan's monthly amount. */
  readonly planned: Money;
  /** What was deposited this month so far. */
  readonly deposited: Money;
  readonly saving: MonthSaving;
  /**
   * נשאר בעו"ש: the עו"ש now, less the monthly amount of every row not yet
   * deposited. Null without a balance to start from.
   */
  readonly leftInSource: Money | null;
}

export interface TheMonthInput {
  readonly today: CalendarDate;
  readonly plans: readonly SavingsPlan[];
  readonly deposits: readonly RecordedDeposit[];
  /** Every plan's movements: what each holds decides whether it is finished. */
  readonly movements: readonly SavingsMovement[];
  readonly accounts: readonly MapAccount[];
  readonly sourceAccountId: string | null;
  readonly updates: readonly BalanceUpdate[];
  readonly positions: PositionHistory;
  /** The month's Saving and how complete the month is, read through the Ledger. */
  readonly ledger: { readonly saving: Money; readonly completeness: MonthCompleteness };
}

function inMonth(deposit: RecordedDeposit, month: CalendarMonth): boolean {
  return monthsEqual(monthContaining(deposit.movement.on), month);
}

/** What one plan put into one Position in one month. */
function depositedInto(
  deposits: readonly RecordedDeposit[],
  plan: SavingsPlan,
  position: MapPosition,
  month: CalendarMonth,
): Money | null {
  let total: Money | null = null;
  for (const deposit of deposits) {
    if (deposit.movement.planId !== plan.id || !inMonth(deposit, month)) continue;
    for (const row of deposit.rows) {
      if (row.holder.kind !== "position" || row.holder.id !== position.id) continue;
      total = total === null ? row.amount : add(total, row.amount);
    }
  }
  return total;
}

export function readTheMonth(input: TheMonthInput): TheMonth {
  const { today, updates, positions } = input;
  const month = monthContaining(today);
  const previous = addMonths(month, -1);
  const byId = new Map(input.accounts.map((account) => [account.id, account]));

  const sourceAccount = input.sourceAccountId === null ? null : (byId.get(input.sourceAccountId) ?? null);
  const source: SourceStep | null =
    sourceAccount === null
      ? null
      : {
          account: sourceAccount,
          balance: balanceOn(sourceAccount, updates, today, positions),
          updatedThisMonth: sourceUpdatedThisMonth(sourceAccount, updates, today),
        };

  // A plan that finished this month — its target reached by this month's Deposit —
  // keeps its row, so the Deposit can still be seen and undone.
  const shown = input.plans.flatMap((plan) => {
    const status = planStatus(plan, input.movements, today);
    const deposits = input.deposits
      .filter((deposit) => deposit.movement.planId === plan.id && inMonth(deposit, month))
      .sort((left, right) => compareDates(left.movement.on, right.movement.on));
    return status === "active" || deposits.length > 0 ? [{ plan, status, deposits }] : [];
  });

  const rows: MonthRow[] = shown.map(({ plan, status, deposits }) => {
    const account = byId.get(depositAccountOf(plan, input.movements)) ?? null;
    const own = account === null ? [] : positionsOf(positions.positions, account.id);
    const funds = plan.accountIds.flatMap((id) => {
      const fund = byId.get(id);
      return fund === undefined || fund.closedOn !== null || positionsOf(positions.positions, id).length > 0 ? [] : [fund];
    });
    return {
      plan,
      status,
      account,
      funds: own.length > 0 || funds.length < 2 ? [] : funds,
      brokerage: own.length > 0,
      positions: own.map((position) => ({
        position,
        balance: positionBalanceOn(position, positions.updates, today)?.amount ?? null,
        lastMonth: depositedInto(input.deposits, plan, position, previous),
      })),
      defaultAmount: plan.monthly,
      deposits,
      deposited: deposits.reduce((total, deposit) => add(total, deposit.movement.amount), zero(plan.monthly.currency)),
    };
  });

  // מתוכנן is this month's plan: every row shown, a plan finished by this month's
  // Deposit included. What is still to go out is only what active plans still ask.
  const asking = rows.filter((row) => row.status === "active");
  const planned = rows.reduce((total, row) => add(total, row.plan.monthly), zero(SAVINGS_CURRENCY));
  const deposited = rows.reduce((total, row) => add(total, row.deposited), zero(SAVINGS_CURRENCY));
  const outstanding = asking
    .filter((row) => row.deposits.length === 0)
    .reduce((total, row) => add(total, row.plan.monthly), zero(SAVINGS_CURRENCY));

  const balance = source?.balance ?? null;
  const leftInSource = balance === null || balance.amount.currency !== SAVINGS_CURRENCY ? null : subtract(balance.amount, outstanding);

  const { completeness } = input.ledger;
  const saving: MonthSaving =
    completeness === "complete" ? { kind: "complete", amount: input.ledger.saving } : { kind: "incomplete", completeness };

  return { month, source, rows, planned, deposited, saving, leftInSource };
}
