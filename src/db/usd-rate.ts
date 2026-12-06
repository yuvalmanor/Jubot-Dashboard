import { exchangeRate } from "@/domain/money/money";
import { parseBoiRates } from "@/domain/where-is-the-money/boi-rate";
import { type CalendarDate, addDays, dateKey, dateOf } from "@/domain/time/calendar-date";

import { type DatedRate, findLatestRate } from "./money-settings";
import { query } from "./client";

/**
 * The USD/ILS rate מיפוי reads at: Bank of Israel's שער יציג, fetched when the page
 * is read and today's rate is not yet stored. There is no scheduler — the zero-cost
 * stack has none to spare (ADR 0004) and a page nobody opens needs no rate.
 *
 * The parsing is the domain's (src/domain/where-is-the-money/boi-rate.ts); this is
 * the thin edge that fetches and stores. A failed fetch is never hidden: the page is
 * told, and reads the latest stored rate with that rate's own date beside it.
 */

const DEFAULT_SOURCE = "https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0/RER_USD_ILS";

/** How far back one fetch asks, so a long holiday still finds the last published rate. */
const LOOKBACK_DAYS = 14;
const TIMEOUT_MS = 5_000;

export type RateFreshness =
  /** Today's Bank of Israel rate was already stored. */
  | { readonly kind: "stored" }
  /** Fetched just now. Its date may be before today — a weekend, a holiday, or before the rate is set. */
  | { readonly kind: "fetched" }
  /** The fetch failed; `rate` is the latest stored one. */
  | { readonly kind: "failed"; readonly reason: string };

export interface UsdRateReading {
  readonly rate: DatedRate | null;
  /** Whether that rate is Bank of Israel's — anything else is a placeholder or typed, and is not a שער יציג. */
  readonly fromBoi: boolean;
  readonly freshness: RateFreshness;
}

interface BoiRateRow extends Record<string, unknown> {
  rate: string;
  as_of: Date;
}

/**
 * The rate to read at: the latest Bank of Israel rate, and only when none is stored
 * at all, the latest of any other kind. A placeholder dated today must not beat
 * Friday's שער יציג on a Saturday just by being newer.
 */
async function latestStored(freshness: RateFreshness): Promise<UsdRateReading> {
  const rows = await query<BoiRateRow>(
    `select rate, as_of
       from fx_rates
      where base = 'USD' and quote = 'ILS' and source = 'boi'
      order by as_of desc
      limit 1`,
  );
  const boi = rows[0];
  if (boi !== undefined) {
    return { rate: { ...exchangeRate("USD", "ILS", Number(boi.rate)), asOf: boi.as_of }, fromBoi: true, freshness };
  }
  return { rate: await findLatestRate("USD", "ILS"), fromBoi: false, freshness };
}

async function hasBoiRateFor(day: CalendarDate): Promise<boolean> {
  const rows = await query(
    `select 1 from fx_rates where base = 'USD' and quote = 'ILS' and source = 'boi' and as_of = $1::date`,
    [dateKey(day)],
  );
  return rows.length > 0;
}

async function fetchBoiText(from: CalendarDate, to: CalendarDate): Promise<string> {
  // Overridable so a failed fetch can be exercised on purpose; never set in production.
  const source = process.env.BOI_RATE_URL ?? DEFAULT_SOURCE;
  const url = `${source}?startperiod=${dateKey(from)}&endperiod=${dateKey(to)}&format=csv`;
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Bank of Israel answered ${response.status}`);
  return response.text();
}

/**
 * How long one answer from the Bank of Israel stands before it is asked again.
 *
 * Today's rate is missing all weekend, on every holiday, and every weekday until
 * the afternoon publication. Without a pause, each of those hours turned every
 * page that reads the rate into a round trip to the Bank of Israel and a rewrite
 * of the same fortnight of rows. Half an hour still picks up the day's rate soon
 * after it is published.
 */
const RECHECK_MS = 30 * 60_000;
/** A failed ask is retried sooner — the failure is on the page, and it may have been a blip. */
const RETRY_FAILED_MS = 3 * 60_000;

/**
 * The last time this server asked, and what it was told. Kept in memory, so a
 * fresh server instance asks once on its first read; nothing about it is stored.
 */
let lastAsked: { readonly day: string; readonly at: number; readonly freshness: RateFreshness } | null = null;

/**
 * The rate for today's page. Fetches only when today's Bank of Israel rate is not
 * yet stored and this server has not asked in the last half hour, stores every day
 * the answer holds, and then reads back the latest stored rate — so the figure on
 * the page is always one the database holds.
 */
export async function readUsdRate(now: Date = new Date()): Promise<UsdRateReading> {
  const today = dateOf(now);
  if (await hasBoiRateFor(today)) {
    return latestStored({ kind: "stored" });
  }

  const day = dateKey(today);
  const wait = lastAsked?.freshness.kind === "failed" ? RETRY_FAILED_MS : RECHECK_MS;
  if (lastAsked !== null && lastAsked.day === day && now.getTime() - lastAsked.at < wait) {
    return latestStored(lastAsked.freshness);
  }

  let freshness: RateFreshness;
  try {
    const observations = parseBoiRates(await fetchBoiText(addDays(today, -LOOKBACK_DAYS), today));
    if (observations.length === 0) {
      throw new Error(`Bank of Israel published no rate in the last ${LOOKBACK_DAYS} days`);
    }
    // One statement for the whole answer, and a row is rewritten only when it changed.
    await query(
      `insert into fx_rates (base, quote, rate, as_of, source)
       select 'USD', 'ILS', r.rate, r.as_of, 'boi'
         from unnest($1::numeric[], $2::date[]) as r(rate, as_of)
       on conflict (base, quote, as_of) do update set rate = excluded.rate, source = 'boi'
         where fx_rates.rate is distinct from excluded.rate or fx_rates.source is distinct from 'boi'`,
      [observations.map((observation) => observation.rate), observations.map((observation) => dateKey(observation.on))],
    );
    freshness = { kind: "fetched" };
  } catch (error) {
    freshness = { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  lastAsked = { day, at: now.getTime(), freshness };
  return latestStored(freshness);
}
