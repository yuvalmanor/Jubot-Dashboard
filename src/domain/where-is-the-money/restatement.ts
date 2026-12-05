/**
 * Restatement Adapter — the dated balances, read back in the shape the rest of
 * the app already understands.
 *
 * Framework-free per ADR 0004.
 *
 * שווי נטו, the Annual Review and the מאזן reconciliation were written against
 * Snapshots: a dated restatement of every Account at one rate. מיפוי no longer
 * takes those (ADR 0007), so this builds one for any date out of Balance History,
 * Line Sources and that date's rate, and the analytics run on it unchanged.
 *
 * - **A balance is the latest on or before the date**, per Balance History. An
 *   Account nobody had stated a figure for by then has no line, not a zero one.
 * - **The rate is the date's own**, never the day a figure was typed: a balance
 *   typed in March and read in June converts at June's rate. A date with no rate
 *   stored on or before it carries none, and the analytics break the line there.
 * - **Projects and RSU read as lines**, under the Account they replaced where one
 *   was named, so the settings that name those Accounts keep finding them.
 * - **RSU on a past date** is the shares held on that date at the latest vest or
 *   sale price recorded on or before it (decided 2026-12-05). The RSU page's own
 *   position does the counting; the 24-month rule is not touched here.
 * - **History begins with the first typed balance.** Nothing is read from the old
 *   Snapshot tables.
 */

import { type Money } from "@/domain/money/money";
import {
  type Project,
  type ProjectValuation,
  latestValuation,
} from "@/domain/projects/projects";
import {
  type Grant,
  type Sale,
  type SharePrice,
  type Vest,
  readPosition,
  valueOf,
} from "@/domain/rsu/rsu-position";
import {
  type Account,
  type Snapshot,
  type SnapshotLine,
  type ValueBasis,
  buildAccount,
  buildSnapshot,
} from "@/domain/snapshot/snapshot";
import { type CalendarDate, compareDates, dateKey, datesEqual } from "@/domain/time/calendar-date";

import { ASSET_CLASS_LABELS, type MapAccount, derivedCategory } from "./account";
import { type BalanceUpdate, type PositionHistory, balanceOn } from "./balance-history";
import { accountsCarriedByLines, typedAccounts } from "./line-sources";
import { type StoredRate, rateOn } from "./rate-history";

/** Everything a restatement is read from. The same for every date. */
export interface RestatementSources {
  readonly accounts: readonly MapAccount[];
  readonly updates: readonly BalanceUpdate[];
  readonly positions: PositionHistory;
  readonly projects: readonly Project[];
  readonly totalCosts: ReadonlyMap<string, Money>;
  readonly valuations: readonly ProjectValuation[];
  readonly rsu: {
    readonly grants: readonly Grant[];
    readonly vests: readonly Vest[];
    readonly sales: readonly Sale[];
  };
  /** The Account the RSU position used to be carried in, from the settings. */
  readonly rsuAccountId: string | null;
  readonly rates: readonly StoredRate[];
}

/** The id RSU reads under when no Account was named for it. */
export const RSU_RESTATEMENT_ID = "rsu";

/**
 * The id a Project reads under: the Account it names, so the settings that name
 * that Account keep finding it — unless the RSU line or another Project names the
 * same Account, in which case each reads under its own id rather than one line
 * being lost or two colliding. Nothing in the schema makes the named Account unique.
 */
export function projectRestatementId(sources: RestatementSources, project: Project): string {
  const own = `project:${project.id}`;
  if (project.accountId === null || project.accountId === sources.rsuAccountId) return own;
  const sharing = sources.projects.filter((other) => other.accountId === project.accountId);
  return sharing.length === 1 ? project.accountId : own;
}

// --- the price RSU reads at on a date ------------------------------------------

/**
 * The price recorded on or before a date: the latest sale's, else the latest
 * vest's — the same rule the RSU page offers as its default price, read as of the
 * date instead of today.
 */
export function knownPriceOn(
  rsu: RestatementSources["rsu"],
  on: CalendarDate,
): { readonly price: SharePrice; readonly on: CalendarDate } | null {
  let sale: Sale | null = null;
  for (const candidate of rsu.sales) {
    if (compareDates(candidate.soldOn, on) > 0) continue;
    if (sale === null || compareDates(candidate.soldOn, sale.soldOn) > 0) sale = candidate;
  }
  if (sale !== null) return { price: sale.price, on: sale.soldOn };

  let vest: Vest | null = null;
  for (const candidate of rsu.vests) {
    if (compareDates(candidate.vestedOn, on) > 0) continue;
    if (vest === null || compareDates(candidate.vestedOn, vest.vestedOn) > 0) vest = candidate;
  }
  return vest === null ? null : { price: vest.priceAtVest, on: vest.vestedOn };
}

// --- the Accounts, in the old shape -------------------------------------------

function projectBasisOn(sources: RestatementSources, project: Project, on: CalendarDate): ValueBasis {
  return latestValuation(sources.valuations, project.id, on)?.basis ?? "cost";
}

function earliest(dates: readonly CalendarDate[]): CalendarDate | null {
  return dates.reduce<CalendarDate | null>(
    (first, date) => (first === null || compareDates(date, first) < 0 ? date : first),
    null,
  );
}

function typed(sources: RestatementSources): readonly MapAccount[] {
  const carried = accountsCarriedByLines({ projects: sources.projects, rsuAccountId: sources.rsuAccountId });
  return typedAccounts(sources.accounts, carried);
}

/**
 * Every Account a restatement can hold, in the shape the analytics read: the typed
 * ones, one per Project, and one for RSU. The old category is derived from Bucket
 * and Asset Class, never chosen. A typed figure is an exact market figure and real
 * estate reads at cost, as the old screens already read an Account added on
 * מיפוי. A Project reads at the basis of its latest Valuation on `asOf` — the date
 * being read — or at cost before any was stated (ADR 0005).
 */
export function restatedAccounts(sources: RestatementSources, asOf: CalendarDate): readonly Account[] {
  const accounts: Account[] = typed(sources).map((account) => {
    const category = derivedCategory(account.bucket, account.assetClass);
    return buildAccount(account.id, {
      personId: account.holderId,
      name: account.name,
      currency: account.currency,
      valueBasis: category === "property" ? "cost" : "market",
      category,
      assetKind: ASSET_CLASS_LABELS[account.assetClass],
      openedOn: account.openedOn,
      closedOn: account.closedOn,
    });
  });

  for (const project of sources.projects) {
    accounts.push(
      buildAccount(projectRestatementId(sources, project), {
        personId: null,
        name: project.name,
        currency: project.currency,
        valueBasis: projectBasisOn(sources, project, asOf),
        category: derivedCategory("investments", "real_estate"),
        assetKind: ASSET_CLASS_LABELS.real_estate,
        openedOn: project.startedOn,
      }),
    );
  }

  const firstVest = earliest(sources.rsu.vests.map((vest) => vest.vestedOn));
  if (sources.rsu.grants.length > 0 && firstVest !== null) {
    const currency = sources.rsu.vests[0]?.priceAtVest.currency ?? "USD";
    accounts.push(
      buildAccount(sources.rsuAccountId ?? RSU_RESTATEMENT_ID, {
        personId: null,
        name: "RSU",
        currency,
        valueBasis: "market",
        category: derivedCategory("investments", "capital_market"),
        assetKind: ASSET_CLASS_LABELS.capital_market,
        openedOn: firstVest,
      }),
    );
  }

  return accounts;
}

// --- one date ------------------------------------------------------------------

function lineOf(accountId: string, balance: Money, measuredOn: CalendarDate, on: CalendarDate): SnapshotLine {
  return {
    accountId,
    balance,
    source: datesEqual(measuredOn, on) ? "entered" : "carried",
    measuredOn,
  };
}

/**
 * The Snapshot-shaped restatement of a date. Its id is the date itself, so a
 * reading can be named in a link.
 */
export function restateOn(sources: RestatementSources, on: CalendarDate): Snapshot {
  const lines: SnapshotLine[] = [];

  for (const account of typed(sources)) {
    // Closed on the day means gone that day: the money is typed into wherever it went.
    if (account.closedOn !== null && compareDates(on, account.closedOn) >= 0) continue;
    const balance = balanceOn(account, sources.updates, on, sources.positions);
    if (balance === null) continue;
    lines.push(lineOf(account.id, balance.amount, balance.on, on));
  }

  for (const project of sources.projects) {
    if (compareDates(project.startedOn, on) > 0) continue;
    const valuation = latestValuation(sources.valuations, project.id, on);
    if (valuation !== null) {
      lines.push(lineOf(projectRestatementId(sources, project), valuation.amount, valuation.statedOn, on));
      continue;
    }
    const totalCost = sources.totalCosts.get(project.id);
    if (totalCost !== undefined) {
      lines.push(lineOf(projectRestatementId(sources, project), totalCost, project.startedOn, on));
    }
  }

  if (sources.rsu.grants.length > 0) {
    const known = knownPriceOn(sources.rsu, on);
    if (known !== null) {
      const position = readPosition({ ...sources.rsu, asOf: on, currency: known.price.currency });
      const held = position.qualifiedShares + position.unqualifiedShares;
      if (held > 0) {
        lines.push(lineOf(sources.rsuAccountId ?? RSU_RESTATEMENT_ID, valueOf(known.price, held), known.on, on));
      }
    }
  }

  const rate = rateOn(sources.rates, on);
  return buildSnapshot({ id: dateKey(on), takenOn: on, rates: rate === null ? [] : [rate.rate], lines });
}

// --- the history -----------------------------------------------------------------

/**
 * The dates history is read at: every day a balance or a Position amount was
 * typed, and today. Nothing before the first typed figure — that is where the
 * history begins — and nothing after today. Newest first, as the analytics'
 * callers have always received their readings.
 */
export function readingDates(sources: RestatementSources, today: CalendarDate): readonly CalendarDate[] {
  const typedDays = [
    ...sources.updates.map((update) => update.on),
    ...sources.positions.updates.map((update) => update.on),
  ].filter((day) => compareDates(day, today) <= 0);
  if (typedDays.length === 0) return [];

  const seen = new Map<string, CalendarDate>();
  for (const day of [...typedDays, today]) seen.set(dateKey(day), day);
  return [...seen.values()].sort((left, right) => compareDates(right, left));
}

/** Every reading of the history, newest first. */
export function restatementHistory(
  sources: RestatementSources,
  today: CalendarDate,
): readonly Snapshot[] {
  return readingDates(sources, today).map((on) => restateOn(sources, on));
}

