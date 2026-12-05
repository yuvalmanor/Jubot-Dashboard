import { loadProjectValuations, loadProjects } from "@/db/projects";
import { loadRsuRecords } from "@/db/rsu";
import { loadHouseholdSettings } from "@/db/settings";
import { readUsdRate } from "@/db/usd-rate";
import {
  loadBalanceUpdates,
  loadMapAccounts,
  loadMapPositions,
  loadPositionBalances,
  loadProjectTotalCosts,
  loadUsdRateHistory,
} from "@/db/where-is-the-money";
import { type Account, type Snapshot } from "@/domain/snapshot/snapshot";
import { type CalendarDate, compareDates, dateOf } from "@/domain/time/calendar-date";
import {
  type RestatementSources,
  restateOn,
  restatedAccounts,
  restatementHistory,
} from "@/domain/where-is-the-money/restatement";

/**
 * The history מיפוי keeps, read back as restatements for the screens that were
 * written against Snapshots — שווי נטו, the Annual Review, the reconciliation and
 * the few panels that read "the latest reading". Gathered here once, at the edge,
 * so every one of them reads the same history (ADR 0004, ADR 0007).
 */
export async function loadRestatementSources(now: Date = new Date()): Promise<RestatementSources> {
  // Today's rate first: reading it may store it, and the history below must hold it.
  await readUsdRate(now);
  const [accounts, updates, positions, positionUpdates, projects, settings, rsu, rates] = await Promise.all([
    loadMapAccounts(),
    loadBalanceUpdates(),
    loadMapPositions(),
    loadPositionBalances(),
    loadProjects(),
    loadHouseholdSettings(),
    loadRsuRecords(),
    loadUsdRateHistory(),
  ]);
  const [valuations, totalCosts] = await Promise.all([
    loadProjectValuations(projects),
    loadProjectTotalCosts(projects),
  ]);

  return {
    accounts,
    updates,
    positions: { positions, updates: positionUpdates },
    projects,
    totalCosts,
    valuations,
    rsu,
    rsuAccountId: settings.rsuAccountId,
    rates,
  };
}

export interface History {
  readonly today: CalendarDate;
  /** Every reading, newest first. Empty until the first balance is typed. */
  readonly snapshots: readonly Snapshot[];
  /** Read with the basis each Project has today. */
  readonly accounts: readonly Account[];
}

export async function loadHistory(now: Date = new Date()): Promise<History> {
  const today = dateOf(now);
  const sources = await loadRestatementSources(now);
  return {
    today,
    snapshots: restatementHistory(sources, today),
    accounts: restatedAccounts(sources, today),
  };
}

/**
 * One date's reading, or `null` before the history begins. A date after today is
 * read as today: nothing is known about a day that has not come.
 */
export async function loadRestatementOn(
  on: CalendarDate,
  now: Date = new Date(),
): Promise<{ readonly snapshot: Snapshot; readonly accounts: readonly Account[] } | null> {
  const today = dateOf(now);
  const date = compareDates(on, today) > 0 ? today : on;
  const sources = await loadRestatementSources(now);
  const firstTyped = [...sources.updates, ...sources.positions.updates].some(
    (update) => compareDates(update.on, date) <= 0,
  );
  if (!firstTyped) return null;
  return { snapshot: restateOn(sources, date), accounts: restatedAccounts(sources, date) };
}
