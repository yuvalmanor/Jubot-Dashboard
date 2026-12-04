/**
 * Where Is The Money (מיפוי) — Accounts in their new shape.
 *
 * Framework-free per ADR 0004.
 *
 * An Account is a place money sits. Two independent questions describe it:
 * **Bucket** — what the money is *for* (נזילות / השקעות / פנסיוני) — and **Asset
 * Class** — what the money is actually *in* (מזומן / שוק ההון / נדל"ן). A Company's
 * Mercury account is נזילות by Bucket and נדל"ן by Asset Class, and a pension is
 * פנסיוני by Bucket and שוק ההון by Asset Class; neither question answers the other.
 *
 * The Account Holder (על שם) is a label on a personal account and nothing more:
 * nothing on מיפוי is split between the two People. A Company's account has none.
 */

import { type Currency, isCurrency } from "@/domain/money/money";
import { type CalendarDate, compareDates } from "@/domain/time/calendar-date";

// --- Bucket and Asset Class ---------------------------------------------------

export type Bucket = "liquid" | "investments" | "pension";

/** In the order the page reads them. */
export const BUCKETS: readonly Bucket[] = ["liquid", "investments", "pension"];

export const BUCKET_LABELS: Record<Bucket, string> = {
  liquid: "נזילות",
  investments: "השקעות",
  pension: "פנסיוני",
};

export function isBucket(value: unknown): value is Bucket {
  return typeof value === "string" && (BUCKETS as readonly string[]).includes(value);
}

export type AssetClass = "cash" | "capital_market" | "real_estate";

export const ASSET_CLASSES: readonly AssetClass[] = ["cash", "capital_market", "real_estate"];

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  cash: "מזומן",
  capital_market: "שוק ההון",
  real_estate: 'נדל"ן',
};

export function isAssetClass(value: unknown): value is AssetClass {
  return typeof value === "string" && (ASSET_CLASSES as readonly string[]).includes(value);
}

/**
 * The old screens' category, derived and never chosen. They key on it until they
 * retire, so it is a function of Bucket and Asset Class rather than a third thing
 * anybody could set out of step with them. The database trigger on `accounts`
 * applies the same table.
 */
export type LegacyCategory = "liquid" | "investments" | "pension" | "property";

export function derivedCategory(bucket: Bucket, assetClass: AssetClass): LegacyCategory {
  if (bucket === "liquid") return "liquid";
  if (bucket === "pension") return "pension";
  return assetClass === "real_estate" ? "property" : "investments";
}

// --- the Account --------------------------------------------------------------

export interface MapAccount {
  readonly id: string;
  /** The household's own naming — `עו"ש`, `Mercury — CGM ALPHA`. */
  readonly name: string;
  /** What the account is held in. Balances are never pre-converted. */
  readonly currency: Currency;
  readonly bucket: Bucket;
  readonly assetClass: AssetClass;
  /** על שם — a Person's id, or null for an account in nobody's name. */
  readonly holderId: string | null;
  readonly openedOn: CalendarDate;
  /** Closing is a lifespan, never a delete: the history stays where it was. */
  readonly closedOn: CalendarDate | null;
}

export interface MapAccountDefinition {
  readonly name: string;
  readonly currency: Currency;
  readonly bucket: Bucket;
  readonly assetClass: AssetClass;
  readonly holderId?: string | null;
  readonly openedOn: CalendarDate;
  readonly closedOn?: CalendarDate | null;
}

export class InvalidMapAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMapAccountError";
  }
}

export const ACCOUNT_NAME_MAX = 60;

/** Trim and collapse inner whitespace. An empty or overlong name is refused. */
export function normaliseName(name: string): string {
  const normalised = name.trim().replace(/\s+/g, " ");
  if (normalised.length === 0) {
    throw new InvalidMapAccountError("An account name cannot be empty");
  }
  if (normalised.length > ACCOUNT_NAME_MAX) {
    throw new InvalidMapAccountError(
      `An account name cannot exceed ${ACCOUNT_NAME_MAX} characters, received ${normalised.length}`,
    );
  }
  return normalised;
}

export function buildMapAccount(id: string, definition: MapAccountDefinition): MapAccount {
  if (!isCurrency(definition.currency)) {
    throw new InvalidMapAccountError(`Unknown currency ${String(definition.currency)}`);
  }
  if (!isBucket(definition.bucket)) {
    throw new InvalidMapAccountError(`Bucket must be one of ${BUCKETS.join(", ")}`);
  }
  if (!isAssetClass(definition.assetClass)) {
    throw new InvalidMapAccountError(`Asset Class must be one of ${ASSET_CLASSES.join(", ")}`);
  }
  const closedOn = definition.closedOn ?? null;
  if (closedOn !== null && compareDates(closedOn, definition.openedOn) < 0) {
    throw new InvalidMapAccountError("An account cannot be closed before it was opened");
  }
  const holderId = definition.holderId ?? null;

  return {
    id,
    name: normaliseName(definition.name),
    currency: definition.currency,
    bucket: definition.bucket,
    assetClass: definition.assetClass,
    holderId: holderId === null || holderId.trim().length === 0 ? null : holderId,
    openedOn: definition.openedOn,
    closedOn,
  };
}

/**
 * Whether the page lists it. The page is "where the money is now", so an Account
 * is listed until it is closed — closing it today takes it off today's page. Its
 * balance on a past date is Balance History's question, not this one.
 */
export function isListed(account: MapAccount): boolean {
  return account.closedOn === null;
}
