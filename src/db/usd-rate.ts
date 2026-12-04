import { parseBoiRates } from "@/domain/where-is-the-money/boi-rate";
import { type CalendarDate, addDays, dateKey, dateOf, datesEqual } from "@/domain/time/calendar-date";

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
  readonly freshness: RateFreshness;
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
 * The rate for today's page. Fetches only when today's Bank of Israel rate is not
 * yet stored, stores every day the answer holds, and then reads back the latest
 * stored rate — so the figure on the page is always one the database holds.
 */
export async function readUsdRate(now: Date = new Date()): Promise<UsdRateReading> {
  const today = dateOf(now);
  if (await hasBoiRateFor(today)) {
    return { rate: await findLatestRate("USD", "ILS"), freshness: { kind: "stored" } };
  }

  try {
    const observations = parseBoiRates(await fetchBoiText(addDays(today, -LOOKBACK_DAYS), today));
    if (observations.length === 0) {
      throw new Error(`Bank of Israel published no rate in the last ${LOOKBACK_DAYS} days`);
    }
    for (const observation of observations) {
      await query(
        `insert into fx_rates (base, quote, rate, as_of, source)
         values ('USD', 'ILS', $1, $2::date, 'boi')
         on conflict (base, quote, as_of) do update set rate = excluded.rate, source = 'boi'`,
        [observation.rate, dateKey(observation.on)],
      );
    }
    return { rate: await findLatestRate("USD", "ILS"), freshness: { kind: "fetched" } };
  } catch (error) {
    return {
      rate: await findLatestRate("USD", "ILS"),
      freshness: { kind: "failed", reason: error instanceof Error ? error.message : String(error) },
    };
  }
}

/** Whether a stored rate is dated today. */
export function isRateForToday(rate: DatedRate, now: Date = new Date()): boolean {
  return datesEqual(dateOf(rate.asOf), dateOf(now));
}
