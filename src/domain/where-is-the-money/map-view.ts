/**
 * Map View — the only arithmetic on מיפוי.
 *
 * Framework-free per ADR 0004.
 *
 * It takes the lines for one date and the rate for that date and returns
 * everything the page shows. A line may come from a typed Account, a Project or
 * the RSU page; Map View does not ask which.
 *
 * Each line is converted to shekels **once**, and every figure on the page is a
 * sum of those shekel figures. So the Bucket subtotals, the ₪ / $ split and the
 * Asset Class split each add up to the total exactly — no agora is lost to a
 * second rounding of a converted sum.
 */

import {
  type Currency,
  type ExchangeRate,
  type Money,
  add,
  convert,
  zero,
} from "@/domain/money/money";

import { ASSET_CLASSES, type AssetClass, BUCKETS, type Bucket } from "./account";

export interface MapLine {
  readonly id: string;
  readonly name: string;
  readonly bucket: Bucket;
  readonly assetClass: AssetClass;
  /** In the line's own currency. */
  readonly amount: Money;
}

export interface MapLineReading extends MapLine {
  readonly inShekels: Money;
}

export interface CurrencyShare {
  /** The sum in the currency itself. */
  readonly native: Money;
  /** The same lines, in shekels. */
  readonly inShekels: Money;
}

export interface AssetClassSplit {
  readonly byAssetClass: Record<AssetClass, Money>;
  readonly total: Money;
}

export interface MapReading {
  readonly lines: readonly MapLineReading[];
  readonly total: Money;
  readonly byBucket: Record<Bucket, Money>;
  readonly byCurrency: Record<Currency, CurrencyShare>;
  /** With the פנסיוני Bucket counted, and without it. */
  readonly assetClasses: { readonly withPension: AssetClassSplit; readonly withoutPension: AssetClassSplit };
}

export class MissingMapRateError extends Error {
  constructor(readonly currency: Currency) {
    super(`No ${currency}/ILS rate was given, so a ${currency} line cannot be read in shekels`);
    this.name = "MissingMapRateError";
  }
}

const SHEKEL: Currency = "ILS";

function inShekels(amount: Money, rate: ExchangeRate | null): Money {
  if (amount.currency === SHEKEL) return amount;
  if (rate === null || rate.from !== amount.currency || rate.to !== SHEKEL) {
    throw new MissingMapRateError(amount.currency);
  }
  return convert(amount, rate);
}

function emptyBy<Key extends string>(keys: readonly Key[], currency: Currency): Record<Key, Money> {
  return Object.fromEntries(keys.map((key) => [key, zero(currency)])) as Record<Key, Money>;
}

function splitByAssetClass(lines: readonly MapLineReading[]): AssetClassSplit {
  const byAssetClass = emptyBy(ASSET_CLASSES, SHEKEL);
  let total = zero(SHEKEL);
  for (const line of lines) {
    byAssetClass[line.assetClass] = add(byAssetClass[line.assetClass], line.inShekels);
    total = add(total, line.inShekels);
  }
  return { byAssetClass, total };
}

/**
 * Read the lines at a rate. `rate` is the dollar's rate in shekels (`USD → ILS`),
 * or null when there is none — which is refused the moment a dollar line needs it,
 * rather than read as though the line were worth nothing.
 */
export function mapView(lines: readonly MapLine[], rate: ExchangeRate | null): MapReading {
  const readings: MapLineReading[] = lines.map((line) => ({ ...line, inShekels: inShekels(line.amount, rate) }));

  let total = zero(SHEKEL);
  const byBucket = emptyBy(BUCKETS, SHEKEL);
  const byCurrency: Record<Currency, CurrencyShare> = {
    ILS: { native: zero("ILS"), inShekels: zero(SHEKEL) },
    USD: { native: zero("USD"), inShekels: zero(SHEKEL) },
  };

  for (const line of readings) {
    total = add(total, line.inShekels);
    byBucket[line.bucket] = add(byBucket[line.bucket], line.inShekels);
    const share = byCurrency[line.amount.currency];
    byCurrency[line.amount.currency] = {
      native: add(share.native, line.amount),
      inShekels: add(share.inShekels, line.inShekels),
    };
  }

  return {
    lines: readings,
    total,
    byBucket,
    byCurrency,
    assetClasses: {
      withPension: splitByAssetClass(readings),
      withoutPension: splitByAssetClass(readings.filter((line) => line.bucket !== "pension")),
    },
  };
}
