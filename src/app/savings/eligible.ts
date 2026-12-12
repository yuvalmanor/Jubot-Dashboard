import type { Project } from "@/domain/projects/projects";
import { SAVINGS_CURRENCY } from "@/domain/savings/savings-plan";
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
