import { loadFundingSources, loadPlannedProjects } from "@/db/planned-projects";
import { loadProjects } from "@/db/projects";
import { loadRsuRecords } from "@/db/rsu";
import { loadSavingsMovements, loadSavingsPlans, loadSourceAccountId } from "@/db/savings";
import { loadHouseholdSettings } from "@/db/settings";
import { readUsdRate } from "@/db/usd-rate";
import { loadMapAccounts, loadMapPositions } from "@/db/where-is-the-money";
import { zero } from "@/domain/money/money";
import {
  type FundChoice,
  type PlanningRate,
  type SourceContext,
  projectEarmarksOf,
} from "@/domain/projects/planned-project";
import { readPosition } from "@/domain/rsu/rsu-position";
import type { BalanceState } from "@/domain/savings/deposit";
import { earmarksIn, fundBreakdown } from "@/domain/savings/earmarks";
import type { SavingsMovement } from "@/domain/savings/savings-plan";
import { type CalendarDate, dateOf } from "@/domain/time/calendar-date";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { balanceOn } from "@/domain/where-is-the-money/balance-history";
import { rsuLines } from "@/domain/where-is-the-money/line-sources";
import type { MapPosition } from "@/domain/where-is-the-money/position";

import { latestKnownPrice } from "../../rsu/known-price";
import { type AccountContext, isEarmarkedFund, planAccounts } from "../../savings/eligible";

/**
 * What a Planned Project's page and its actions read beside the project itself: the
 * funds a source may draw from, the RSU lines' value, and today's שער יציג.
 */

/**
 * The funds a Project's source may name: a plan's funds, never a brokerage Account
 * and never a pension, which is locked until retirement.
 */
export function fundAccounts(context: AccountContext): readonly MapAccount[] {
  return planAccounts(context).filter(
    (account) => account.bucket !== "pension" && isEarmarkedFund(account, context.positions),
  );
}

/** Each fund a source may draw from, with its bar as the balances and claims stand. */
export function fundChoices(input: {
  readonly accounts: readonly MapAccount[];
  readonly positions: readonly MapPosition[];
  readonly balances: BalanceState;
  readonly movements: readonly SavingsMovement[];
  readonly sources: Parameters<typeof projectEarmarksOf>[0];
  readonly today: CalendarDate;
}): readonly FundChoice[] {
  const claims = projectEarmarksOf(input.sources);
  return input.accounts.map((account) => {
    const balance = balanceOn(account, input.balances.updates, input.today, input.balances.positions);
    const amount = balance?.amount ?? zero(account.currency);
    return {
      accountId: account.id,
      name: account.name,
      breakdown: fundBreakdown(amount, earmarksIn(account.id, input.movements, claims)),
    };
  });
}

export async function loadAccountContext(): Promise<AccountContext> {
  const [accounts, positions, projects, settings, sourceAccountId] = await Promise.all([
    loadMapAccounts(),
    loadMapPositions(),
    loadProjects(),
    loadHouseholdSettings(),
    loadSourceAccountId(),
  ]);
  return { accounts, positions, projects, rsuAccountId: settings.rsuAccountId, sourceAccountId };
}

/** The two RSU lines' value today, at the RSU page's latest price, or null without one. */
export async function loadRsuValues(today: CalendarDate): Promise<SourceContext["rsu"]> {
  const records = await loadRsuRecords();
  if (records.grants.length === 0) return null;
  const known = latestKnownPrice(records);
  if (known === null) return null;
  const lines = rsuLines(readPosition({ ...records, asOf: today }), known.price);
  return { qualified: lines.qualified.amount, unqualified: lines.unqualified.amount };
}

/** Today's שער יציג, named and dated; null when there is no Bank of Israel rate at all. */
export async function loadPlanningRate(): Promise<PlanningRate | null> {
  const reading = await readUsdRate();
  if (reading.rate === null || !reading.fromBoi) return null;
  return {
    rate: { from: reading.rate.from, to: reading.rate.to, rate: reading.rate.rate },
    name: "שער יציג",
    on: dateOf(reading.rate.asOf),
  };
}

export async function loadPlanning() {
  const today = dateOf(new Date());
  const [context, settings, plannedProjects, sources, plans, movements, rsu, rate] = await Promise.all([
    loadAccountContext(),
    loadHouseholdSettings(),
    loadPlannedProjects(),
    loadFundingSources(),
    loadSavingsPlans(),
    loadSavingsMovements(),
    loadRsuValues(today),
    loadPlanningRate(),
  ]);
  return { today, context, taxRates: settings.taxRates, plannedProjects, sources, plans, movements, rsu, rate };
}
