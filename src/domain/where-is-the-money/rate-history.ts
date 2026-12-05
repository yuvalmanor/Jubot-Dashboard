/**
 * The dollar's rate on a date — the rate a figure for that date is read at.
 *
 * Framework-free per ADR 0004.
 *
 * A figure is converted at the rate of the date being read, never the date it was
 * typed (ADR 0007): a dollar balance left alone still shows the dollar moving. The
 * rate on a date is the latest stored on or before it — Bank of Israel publishes
 * none on a weekend or a holiday — and a Bank of Israel rate always beats any other
 * kind, so a placeholder dated today cannot stand in for Friday's שער יציג. Only
 * when no Bank of Israel rate is stored on or before the date does another kind
 * read. A date before every stored rate has none, and says so: falling back to a
 * later rate would quietly erase what the dollar did in between.
 */

import { type ExchangeRate } from "@/domain/money/money";
import { type CalendarDate, compareDates } from "@/domain/time/calendar-date";

export interface StoredRate {
  readonly on: CalendarDate;
  readonly rate: ExchangeRate;
  /** Bank of Israel's שער יציג, as opposed to a typed or placeholder rate. */
  readonly official: boolean;
}

function latestOnOrBefore(rates: readonly StoredRate[], date: CalendarDate): StoredRate | null {
  let latest: StoredRate | null = null;
  for (const rate of rates) {
    if (compareDates(rate.on, date) > 0) continue;
    if (latest === null || compareDates(rate.on, latest.on) > 0) latest = rate;
  }
  return latest;
}

export function rateOn(rates: readonly StoredRate[], date: CalendarDate): StoredRate | null {
  return (
    latestOnOrBefore(
      rates.filter((rate) => rate.official),
      date,
    ) ?? latestOnOrBefore(rates, date)
  );
}
