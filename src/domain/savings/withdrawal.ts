/**
 * Withdrawal (משיכה) — spending a plan's money, and ending the plan.
 *
 * Framework-free per ADR 0004.
 *
 * One function takes the plan, what leaves each of its funds (prefilled from its
 * Earmarks, editable), the day and the dated balances, and returns as one value
 * every change: each fund's new row with a negative Contribution, the withdrawal
 * movements, the release of whatever each Earmark has left, and the day the plan
 * moves to the archive. The caller writes it in one transaction.
 *
 * The rules (ADR 0008):
 *
 * - **The money leaves the household.** A fund goes down by what was withdrawn, and
 *   nothing else goes up: the household total falls by exactly that much. The row
 *   notes it as a negative Contribution, so the fund's return does not read the
 *   car as a loss.
 * - **What is left returns to פנוי.** A car that cost 110,000 out of a 120,000
 *   Earmark releases the other 10,000: a release movement takes the Earmark to
 *   exactly nothing, and the fund's balance is untouched by it.
 * - **No more than the Earmark, no more than the balance.** Money no plan claims is
 *   assigned to the plan first; a fund never goes below nought.
 * - **One row per Account per day**, exactly as for a Deposit.
 * - **A plan saving for a Planned Project is not withdrawn on its own.** Its money
 *   is spent through the Project, at צור פרויקט.
 * - **A plan linked to a Project pays into it.** Once צור פרויקט made the Project,
 *   the plan's Withdrawal becomes one more Funding Leg — converted shekels, at the
 *   rate confirmed — and raises the Project's Total Cost by the same amount, so the
 *   money leaving the fund arrives on the Project's line on מיפוי.
 * - **A brokerage Account releases, it does not pay out.** It is not split into
 *   Earmarks and is updated through its Positions, so ending a brokerage plan
 *   leaves its money where it is; selling is typed on מיפוי.
 */

import { type ExchangeRate, type Money, add, compare, format, isNegative, isZero, negate, subtract, zero } from "@/domain/money/money";
import { type FundingLeg, type Project, buildFundingLeg, legInPotCurrency } from "@/domain/projects/projects";
import { type CalendarDate, compareDates, dateKey } from "@/domain/time/calendar-date";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { positionsOf } from "@/domain/where-is-the-money/position";

import { type BalanceState, type MovementRow, accountRows, addToDay } from "./deposit";
import { SAVINGS_CURRENCY, type SavingsMovement, type SavingsPlan, splitByAccount } from "./savings-plan";

export class WithdrawalRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WithdrawalRefusedError";
  }
}

/** What leaves one fund. */
export interface FundWithdrawal {
  readonly accountId: string;
  readonly amount: Money;
}

export interface WithdrawalRequest {
  readonly plan: SavingsPlan;
  readonly accounts: readonly MapAccount[];
  /** Today, on the page. */
  readonly on: CalendarDate;
  /** What leaves each fund. A fund left out gives nothing and is released whole. */
  readonly amounts: readonly FundWithdrawal[];
  /** Ids for the movements, in the order they are made. */
  readonly newId: () => string;
  /** The Project the money pays into: required for a plan linked to one. */
  readonly into?: IntoProject;
}

/** The Project a Withdrawal pays into, and what is needed to make its Funding Leg. */
export interface IntoProject {
  readonly project: Project;
  /** The Project's Total Cost before the Withdrawal; null when none was stated. */
  readonly totalCost: Money | null;
  /** The rate the shekels were converted at; null when the Project is run in shekels. */
  readonly rate: ExchangeRate | null;
  readonly legId: string;
  /** What the leg is called; the plan's own name by default. */
  readonly source?: string;
}

/** What a plan's money is called as a Funding Leg: "חיסכון · CGM 3". */
export function planLegSource(plan: SavingsPlan): string {
  return `חיסכון · ${plan.name}`.slice(0, 60);
}

export interface WithdrawalOutcome {
  readonly planId: string;
  /** The plan moves to the archive on this day. */
  readonly archivedOn: CalendarDate;
  /** The withdrawals, then the releases. */
  readonly movements: readonly SavingsMovement[];
  /** What each withdrawal did to a fund's row. */
  readonly rows: readonly { readonly movementId: string; readonly row: MovementRow }[];
  /** Whole rows to write for the day, one per fund money left. */
  readonly balances: readonly BalanceUpdate[];
  /** Everything that left the household. */
  readonly withdrawn: Money;
  /** Everything released to פנוי. */
  readonly released: Money;
  /** The Funding Leg the money became, when it paid into a Project and something left. */
  readonly leg: FundingLeg | null;
  /** The Project's Total Cost after the leg, when it paid into a Project. */
  readonly totalCost: Money | null;
}

/** What a withdrawal offers before anything is typed: each fund's Earmark, in full. */
export function withdrawalPrefill(plan: SavingsPlan, movements: readonly SavingsMovement[]): readonly FundWithdrawal[] {
  return splitByAccount(plan, movements).filter((share) => !isNegative(share.amount));
}

export function withdraw(
  request: WithdrawalRequest,
  movements: readonly SavingsMovement[],
  state: BalanceState,
): WithdrawalOutcome {
  const { plan, on } = request;
  const currency = SAVINGS_CURRENCY;
  if (plan.archivedOn !== null) throw new WithdrawalRefusedError(`${plan.name} כבר נמשכה`);
  const into = request.into ?? null;
  if (into === null && plan.plannedProjectId !== null && plan.projectId === null) {
    throw new WithdrawalRefusedError(`${plan.name} חוסכת לפרויקט בתכנון; הכסף שלה יוצא דרך הפרויקט`);
  }
  if (into === null && plan.projectId !== null) {
    throw new WithdrawalRefusedError(`${plan.name} חוסכת לפרויקט; המשיכה נכנסת אליו כרגל מימון`);
  }
  if (into !== null && plan.projectId !== null && into.project.id !== plan.projectId) {
    throw new WithdrawalRefusedError(`${plan.name} חוסכת לפרויקט אחר`);
  }

  const earmarks = splitByAccount(plan, movements);
  const seen = new Set<string>();
  const out = new Map<string, Money>();
  for (const entry of request.amounts) {
    if (seen.has(entry.accountId)) throw new WithdrawalRefusedError("קרן הוקלדה פעמיים");
    seen.add(entry.accountId);
    if (entry.amount.currency !== currency) throw new WithdrawalRefusedError("משיכה היא בשקלים");
    if (isNegative(entry.amount)) throw new WithdrawalRefusedError("משיכה אינה יכולה להיות שלילית");
    if (isZero(entry.amount)) continue;
    const account = request.accounts.find((candidate) => candidate.id === entry.accountId);
    if (account === undefined) throw new WithdrawalRefusedError("הקרן אינה קיימת");
    const earmark = earmarks.find((share) => share.accountId === entry.accountId)?.amount ?? zero(currency);
    if (compare(entry.amount, earmark) > 0) {
      throw new WithdrawalRefusedError(
        `מ${account.name} אפשר למשוך עד ${format(earmark, { withMinorUnits: false })}, הייעוד של ${plan.name}. ` +
          "כסף פנוי בקרן מייעדים לתוכנית קודם.",
      );
    }
    if (positionsOf(state.positions.positions, account.id).length > 0) {
      throw new WithdrawalRefusedError(`${account.name} מתעדכן דרך ההחזקות שלו; מכירה מוקלדת במיפוי`);
    }
    if (account.closedOn !== null) throw new WithdrawalRefusedError(`${account.name} סגור`);
    if (compareDates(on, account.openedOn) < 0) {
      throw new WithdrawalRefusedError(`${account.name} עוד לא נפתח ב־${dateKey(on)}`);
    }
    out.set(account.id, entry.amount);
  }

  const withdrawals: SavingsMovement[] = [];
  const rows: { movementId: string; row: MovementRow }[] = [];
  const balances: BalanceUpdate[] = [];
  for (const [accountId, amount] of out) {
    const account = request.accounts.find((candidate) => candidate.id === accountId)!;
    const written = addToDay(accountRows(state, accountId), on, negate(amount), account.name);
    if (isNegative(written.row.amount)) {
      throw new WithdrawalRefusedError(
        `ב${account.name} יש ${format(written.before, { withMinorUnits: false })}, והמשיכה היא ${format(amount, { withMinorUnits: false })}. ` +
          "אם היתרה עודכנה מאז, יש לעדכן אותה קודם במיפוי.",
      );
    }
    const id = request.newId();
    withdrawals.push({ id, planId: plan.id, kind: "withdrawal", accountId, on, amount: negate(amount) });
    balances.push({ accountId, on, amount: written.row.amount, contribution: written.row.contribution });
    rows.push({
      movementId: id,
      row: { holder: { kind: "account", id: accountId }, on, amount: negate(amount), rowCreated: written.created },
    });
  }

  // Whatever each Earmark has left goes back to פנוי.
  const releases: SavingsMovement[] = [];
  for (const share of earmarks) {
    const left = subtract(share.amount, out.get(share.accountId) ?? zero(currency));
    if (isZero(left)) continue;
    releases.push({ id: request.newId(), planId: plan.id, kind: "release", accountId: share.accountId, on, amount: negate(left) });
  }

  const sum = (list: readonly SavingsMovement[]) => list.reduce((total, movement) => add(total, movement.amount), zero(currency));
  const withdrawn = negate(sum(withdrawals));
  let leg: FundingLeg | null = null;
  let totalCost: Money | null = null;
  if (into !== null) {
    const before = into.totalCost ?? zero(into.project.currency);
    if (!isZero(withdrawn)) {
      leg = buildFundingLeg(
        into.legId,
        { projectId: into.project.id, source: into.source ?? planLegSource(plan), amount: withdrawn, rate: into.rate, paidOn: on },
        into.project,
      );
    }
    totalCost = leg === null ? before : add(before, legInPotCurrency(leg, into.project));
  }
  return {
    planId: plan.id,
    archivedOn: on,
    movements: [...withdrawals, ...releases],
    rows,
    balances,
    withdrawn,
    released: negate(sum(releases)),
    leg,
    totalCost,
  };
}
