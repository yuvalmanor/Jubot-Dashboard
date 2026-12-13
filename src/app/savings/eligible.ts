import type { Project } from "@/domain/projects/projects";
import { InvalidSavingsPlanError, SAVINGS_CURRENCY } from "@/domain/savings/savings-plan";
import { type MapAccount, isListed } from "@/domain/where-is-the-money/account";
import { accountsCarriedByLines, typedAccounts } from "@/domain/where-is-the-money/line-sources";
import { type MapPosition, positionsOf } from "@/domain/where-is-the-money/position";

/**
 * Which Accounts חסכונות may name. The page offers exactly these and the actions
 * refuse anything else, so the two can never disagree.
 */
export interface AccountContext {
  readonly accounts: readonly MapAccount[];
  readonly positions: readonly MapPosition[];
  readonly projects: readonly Project[];
  readonly rsuAccountId: string | null;
  readonly sourceAccountId: string | null;
}

/** The typed, open, shekel lines of מיפוי — never one a Project or the RSU line carries. */
function shekelLines(context: AccountContext): readonly MapAccount[] {
  const carried = accountsCarriedByLines({ projects: context.projects, rsuAccountId: context.rsuAccountId });
  return typedAccounts(context.accounts.filter(isListed), carried).filter(
    (account) => account.currency === SAVINGS_CURRENCY,
  );
}

/** What may be the עו"ש: a shekel נזילות Account updated by one balance of its own. */
export function sourceCandidates(context: AccountContext): readonly MapAccount[] {
  return shekelLines(context).filter(
    (account) => account.bucket === "liquid" && positionsOf(context.positions, account.id).length === 0,
  );
}

/** What a plan may deposit into: any shekel line but the עו"ש itself. */
export function planAccounts(context: AccountContext): readonly MapAccount[] {
  return shekelLines(context).filter((account) => account.id !== context.sourceAccountId);
}

/**
 * Refuse Accounts a plan may not deposit into. `added` must each be one
 * `planAccounts` offers; `all`, the plan's whole list, is either one or more funds
 * or a single Account updated through Positions — a brokerage Account is not split
 * into Earmarks, so it is never one fund among several.
 */
export function checkPlanAccounts(context: AccountContext, added: readonly string[], all: readonly string[] = added): void {
  const allowed = planAccounts(context);
  if (all.length === 0) throw new InvalidSavingsPlanError("יש לבחור לפחות קרן אחת");
  if (added.some((id) => !allowed.some((account) => account.id === id))) {
    throw new InvalidSavingsPlanError("יש לבחור חשבון שקלי פתוח שאינו העו״ש");
  }
  const brokerage = all.filter((id) => positionsOf(context.positions, id).length > 0);
  if (brokerage.length > 0 && all.length > 1) {
    throw new InvalidSavingsPlanError("חשבון עם החזקות הוא החשבון היחיד של התוכנית");
  }
}

/** Whether an Account is split into Earmarks: a fund, not one updated through Positions. */
export function isEarmarkedFund(account: MapAccount, positions: readonly MapPosition[]): boolean {
  return positionsOf(positions, account.id).length === 0;
}
