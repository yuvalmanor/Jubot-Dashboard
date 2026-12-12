/**
 * Returns — money earned, told apart from money put in.
 *
 * Framework-free per ADR 0004.
 *
 * Between two dates, for each line, each Asset Class and the whole:
 *
 * - **the change** in balance;
 * - **the Contributions** — money put in, less money taken out;
 * - **the return** — the change less the Contributions;
 * - and, for a dollar line read in shekels, **the rate effect**: how much of the
 *   shekel change was the dollar moving rather than the market.
 *
 * Four rules give it its shape:
 *
 * - **A change is measured between the figures stated, and so are its
 *   Contributions.** A balance on a date is the latest stated on or before it, so a
 *   pension last stated in January and read in March has not changed — and the
 *   deposits counted against it are those between its two stated figures, never
 *   the two dates picked. Counting February's deposits against a balance nobody had
 *   re-stated since January would read as a loss that never happened.
 * - **A line that arrived in the range is money arriving.** An Account with no
 *   figure on the earlier date — opened since, or first typed since — reads nothing
 *   then, and its first figure counts as a Contribution; its return is measured from
 *   there. A line closed in the range is money leaving: its last figure is taken
 *   out, and only what it did before that is return.
 * - **A vest is not a return.** The RSU page's vests are Contributions at the price
 *   they vested at, and its sales are money taken out at the price they sold for.
 *   The two RSU lines are read here as one: a lot passing its 24 months moves value
 *   from one line to the other, which is neither money in nor return.
 * - **The parts add back to the change exactly.** In shekels the line is read three
 *   times — the earlier figure at the earlier date's rate, the earlier figure at the
 *   later date's rate, and the later figure at the later date's rate — and
 *   Contributions at the later date's rate. The rate effect is the difference of the
 *   first two, the return is what is left, and nothing is lost to rounding. A
 *   Contribution made mid-range at another rate is therefore read at the later rate:
 *   the rate effect is what the dollar did to the money already there.
 */

import { type Currency, type ExchangeRate, type Money, add, convert, subtract, zero } from "@/domain/money/money";
import { type Project, type ProjectValuation } from "@/domain/projects/projects";
import { type Sale, type SharePrice, type Vest, valueOf } from "@/domain/rsu/rsu-position";
import { type CalendarDate, compareDates } from "@/domain/time/calendar-date";

import { ASSET_CLASSES, type AssetClass, type Bucket, type MapAccount } from "./account";
import {
  type BalanceUpdate,
  type PositionHistory,
  type StandingContribution,
  NO_POSITIONS,
  balanceOn,
  contributionsBetween,
  firstBalanceWithin,
  positionContributionsBetween,
} from "./balance-history";
import { projectLine, projectLineId } from "./line-sources";

// --- what Returns reads -------------------------------------------------------------

/** One line between two dates, in its own currency. */
export interface ReturnInput {
  readonly id: string;
  readonly name: string;
  readonly bucket: Bucket;
  readonly assetClass: AssetClass;
  readonly currency: Currency;
  /** The figure on the earlier date, or null when the line had none then. */
  readonly opening: Money | null;
  /** The figure on the later date, or null when the line had none then — closed in the range. */
  readonly closing: Money | null;
  /**
   * Money put in less money taken out, between the two figures. It includes a first
   * figure that arrived in the range, and less a last figure taken out by a close.
   */
  readonly contributions: Money;
}

export class ReturnRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReturnRangeError";
  }
}

/** The two dates in order: the earlier is always the opening, so nothing reads backwards. */
export function orderedRange(from: CalendarDate, to: CalendarDate): { from: CalendarDate; to: CalendarDate } {
  return compareDates(from, to) <= 0 ? { from, to } : { from: to, to: from };
}

/**
 * A typed Account between two dates, or null when it has nothing to say about them:
 * no figure by the later date, or none left once its Positions were all removed.
 */
export function accountReturnInput(
  account: MapAccount,
  history: {
    readonly updates: readonly BalanceUpdate[];
    readonly standing: readonly StandingContribution[];
    readonly positions?: PositionHistory;
  },
  from: CalendarDate,
  to: CalendarDate,
): ReturnInput | null {
  const positions = history.positions ?? NO_POSITIONS;
  const { updates, standing } = history;

  const opening = balanceOn(account, updates, from, positions);
  const start = opening ?? firstBalanceWithin(account, updates, from, to, positions);
  if (start === null) return null;

  const closing = balanceOn(account, updates, to, positions);
  const closedInRange =
    account.closedOn !== null && compareDates(account.closedOn, from) >= 0 && compareDates(account.closedOn, to) < 0;
  const end = closing ?? (closedInRange ? balanceOn(account, updates, account.closedOn as CalendarDate, positions) : null);
  if (end === null) return null;

  let contributions = contributionsBetween(account, updates, standing, start.on, end.on);
  // A Position's Contribution is read over the dates compared, because a sum of
  // Positions is dated by its oldest part (see positionContributionsBetween).
  const positionsAfter = opening === null ? start.on : from;
  const positionsThrough = closing === null ? (account.closedOn as CalendarDate) : to;
  contributions = add(
    contributions,
    positionContributionsBetween(account, positions, positionsAfter, positionsThrough),
  );
  if (opening === null) contributions = add(contributions, start.amount);
  if (closing === null) contributions = subtract(contributions, end.amount);

  return {
    id: account.id,
    name: account.name,
    bucket: account.bucket,
    assetClass: account.assetClass,
    currency: account.currency,
    opening: opening?.amount ?? null,
    closing: closing?.amount ?? null,
    contributions,
  };
}

/**
 * A Project between two dates: its figure (latest Valuation, else Total Cost) on
 * each. A Project started in the range arrives with its figure on its first day,
 * which is a Contribution. Null when it has no figure on a date it needs one.
 */
export function projectReturnInput(input: {
  readonly project: Project;
  readonly totalCost: Money | null;
  readonly valuations: readonly ProjectValuation[];
  readonly from: CalendarDate;
  readonly to: CalendarDate;
}): ReturnInput | null {
  const { project, totalCost, valuations, from, to } = input;
  const figureOn = (on: CalendarDate) => projectLine({ project, totalCost, valuations, on })?.line?.amount ?? null;

  const closing = figureOn(to);
  if (closing === null) return null;

  const startedBefore = compareDates(project.startedOn, from) <= 0;
  const opening = startedBefore ? figureOn(from) : null;
  const arrived = startedBefore ? null : figureOn(project.startedOn);
  if (opening === null && arrived === null) return null;

  return {
    id: projectLineId(project.id),
    name: project.name,
    bucket: "investments",
    assetClass: "real_estate",
    currency: project.currency,
    opening,
    closing,
    contributions: arrived ?? zero(project.currency),
  };
}

// --- RSU ------------------------------------------------------------------------------

export const RSU_RETURN_LINE_ID = "rsu";

/**
 * The RSU page's Contributions in `(after, through]`: each vest at the price it
 * vested at, less each sale at the price it sold for. In the share price's currency.
 */
export function rsuContributionsBetween(
  records: { readonly vests: readonly Vest[]; readonly sales: readonly Sale[] },
  after: CalendarDate,
  through: CalendarDate,
  currency: Currency,
): Money {
  const inRange = (day: CalendarDate) => compareDates(day, after) > 0 && compareDates(day, through) <= 0;
  let total = zero(currency);
  for (const vest of records.vests) {
    if (inRange(vest.vestedOn)) total = add(total, valueOf(vest.priceAtVest, vest.shares));
  }
  for (const sale of records.sales) {
    if (inRange(sale.soldOn)) total = subtract(total, valueOf(sale.price, sale.shares));
  }
  return total;
}

/**
 * RSU between two dates, as one line: both lines' value on each date, and the vests
 * and sales between as its Contributions.
 */
export function rsuReturnInput(input: {
  readonly opening: Money | null;
  readonly closing: Money;
  readonly records: { readonly vests: readonly Vest[]; readonly sales: readonly Sale[] };
  readonly price: SharePrice;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
}): ReturnInput {
  return {
    id: RSU_RETURN_LINE_ID,
    name: "RSU",
    bucket: "investments",
    assetClass: "capital_market",
    currency: input.closing.currency,
    opening: input.opening,
    closing: input.closing,
    contributions: rsuContributionsBetween(input.records, input.from, input.to, input.price.currency),
  };
}

// --- the arithmetic -------------------------------------------------------------------

/** One line's change, Contributions and return. */
export interface ReturnFigures {
  readonly change: Money;
  readonly contributions: Money;
  readonly return: Money;
}

/** The same in shekels, with the part of the change that was the rate. Zero for a shekel line. */
export interface ShekelReturnFigures extends ReturnFigures {
  readonly rateEffect: Money;
}

export interface ReturnRow {
  readonly line: ReturnInput;
  /** In the line's own currency. */
  readonly native: ReturnFigures;
  /** In shekels, or null when a rate the line needs is not stored. */
  readonly inShekels: ShekelReturnFigures | null;
}

export interface ReturnsReading {
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly rows: readonly ReturnRow[];
  /** Every converted row, in shekels. */
  readonly total: ShekelReturnFigures;
  readonly byAssetClass: Record<AssetClass, ShekelReturnFigures>;
  /** Rows left out of every shekel figure for want of a rate. */
  readonly unconverted: readonly ReturnRow[];
}

const SHEKEL: Currency = "ILS";

const NOTHING: ShekelReturnFigures = {
  change: zero(SHEKEL),
  contributions: zero(SHEKEL),
  return: zero(SHEKEL),
  rateEffect: zero(SHEKEL),
};

function plus(left: ShekelReturnFigures, right: ShekelReturnFigures): ShekelReturnFigures {
  return {
    change: add(left.change, right.change),
    contributions: add(left.contributions, right.contributions),
    return: add(left.return, right.return),
    rateEffect: add(left.rateEffect, right.rateEffect),
  };
}

function usable(rate: ExchangeRate | null, currency: Currency): rate is ExchangeRate {
  return rate !== null && rate.from === currency && rate.to === SHEKEL;
}

function nativeFigures(line: ReturnInput): ReturnFigures {
  const opening = line.opening ?? zero(line.currency);
  const closing = line.closing ?? zero(line.currency);
  const change = subtract(closing, opening);
  return { change, contributions: line.contributions, return: subtract(change, line.contributions) };
}

function shekelFigures(
  line: ReturnInput,
  rateFrom: ExchangeRate | null,
  rateTo: ExchangeRate | null,
): ShekelReturnFigures | null {
  if (line.currency === SHEKEL) {
    const native = nativeFigures(line);
    return { ...native, rateEffect: zero(SHEKEL) };
  }
  // The later rate is needed for anything there at the end or put in on the way;
  // the earlier one only for a figure there at the start.
  if (!usable(rateTo, line.currency)) return null;
  const hasOpening = line.opening !== null && line.opening.minorUnits !== 0;
  if (hasOpening && !usable(rateFrom, line.currency)) return null;

  const at = (amount: Money | null, rate: ExchangeRate | null) =>
    amount === null || rate === null ? zero(SHEKEL) : convert(amount, rate);
  const openingThen = hasOpening ? at(line.opening, rateFrom) : zero(SHEKEL);
  const openingNow = hasOpening ? at(line.opening, rateTo) : zero(SHEKEL);
  const closingNow = at(line.closing, rateTo);
  const contributions = convert(line.contributions, rateTo);

  const change = subtract(closingNow, openingThen);
  const rateEffect = subtract(openingNow, openingThen);
  return { change, contributions, rateEffect, return: subtract(subtract(change, rateEffect), contributions) };
}

/**
 * The return on each line between two dates, and by Asset Class and in total, in
 * shekels. `rateFrom` and `rateTo` are the dollar's rate in shekels on each date.
 * A dollar line whose rate is missing keeps its own-currency figures and is left
 * out of the shekel ones — never read at some other date's rate.
 */
export function returnsBetween(input: {
  readonly lines: readonly ReturnInput[];
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly rateFrom: ExchangeRate | null;
  readonly rateTo: ExchangeRate | null;
}): ReturnsReading {
  if (compareDates(input.from, input.to) > 0) {
    throw new ReturnRangeError("The earlier date comes first");
  }
  const rows: ReturnRow[] = input.lines.map((line) => ({
    line,
    native: nativeFigures(line),
    inShekels: shekelFigures(line, input.rateFrom, input.rateTo),
  }));

  const byAssetClass = Object.fromEntries(ASSET_CLASSES.map((assetClass) => [assetClass, NOTHING])) as Record<
    AssetClass,
    ShekelReturnFigures
  >;
  let total = NOTHING;
  for (const row of rows) {
    if (row.inShekels === null) continue;
    total = plus(total, row.inShekels);
    byAssetClass[row.line.assetClass] = plus(byAssetClass[row.line.assetClass], row.inShekels);
  }

  return {
    from: input.from,
    to: input.to,
    rows,
    total,
    byAssetClass,
    unconverted: rows.filter((row) => row.inShekels === null),
  };
}
