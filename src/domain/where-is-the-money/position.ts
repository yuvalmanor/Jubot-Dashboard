/**
 * Where Is The Money (מיפוי) — Positions, with amounts.
 *
 * Framework-free per ADR 0004.
 *
 * A Position is what an Account is invested in — `1159235 ACWI`, `1209220 FTSE`,
 * and "מזומן" for the cash not yet invested — and how much of the Account sits in
 * it, in the Account's own currency. An Account with Positions has no balance of
 * its own: its balance is their sum (Balance History), so it is updated through
 * them and never directly.
 *
 * Asset Class belongs to the Account, never to a Position: the "מזומן" inside פסגות
 * is still שוק ההון money by the Account's reckoning.
 *
 * Removing a Position is a lifespan, never a delete. Its past amounts are part of
 * the Account's past balances, and those must keep reading as they did.
 */

import { type Money } from "@/domain/money/money";
import { type CalendarDate, compareDates, dateKey } from "@/domain/time/calendar-date";

import { type MapAccount } from "./account";

export interface MapPosition {
  readonly id: string;
  readonly accountId: string;
  /** As the household knows it — `ACWI`, `מזומן`. */
  readonly name: string;
  /** The number the fund or exchange states — `1159235` — or null when only the name is known. */
  readonly securityId: string | null;
  /** The day it was removed. From that day on it holds nothing. */
  readonly closedOn: CalendarDate | null;
}

export interface MapPositionDefinition {
  readonly accountId: string;
  readonly name: string;
  readonly securityId?: string | null;
  readonly closedOn?: CalendarDate | null;
}

export class InvalidMapPositionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMapPositionError";
  }
}

export const POSITION_NAME_MAX = 60;
const SECURITY_ID_MAX = 30;

function normalise(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

export function buildMapPosition(id: string, definition: MapPositionDefinition): MapPosition {
  const name = normalise(definition.name);
  if (name.length === 0) throw new InvalidMapPositionError("A Position needs a name");
  if (name.length > POSITION_NAME_MAX) {
    throw new InvalidMapPositionError(`A Position name cannot exceed ${POSITION_NAME_MAX} characters`);
  }
  const securityId = normalise(definition.securityId ?? "");
  if (securityId.length > SECURITY_ID_MAX) {
    throw new InvalidMapPositionError(`A security number cannot exceed ${SECURITY_ID_MAX} characters`);
  }
  return {
    id,
    accountId: definition.accountId,
    name,
    securityId: securityId.length === 0 ? null : securityId,
    closedOn: definition.closedOn ?? null,
  };
}

/**
 * Whether the Position still holds an amount on a date. Removing it takes it out of
 * its Account's sum the same day: the household removes FTSE because it is no
 * longer there, so today's balance must not still count it.
 */
export function isPositionOpenOn(position: MapPosition, date: CalendarDate): boolean {
  return position.closedOn === null || compareDates(date, position.closedOn) < 0;
}

/** The name uninvested cash inside an Account is recorded under. */
export const CASH_POSITION_NAME = "מזומן";

/**
 * The Positions an opened Account lists today: its own, not removed, by name, with
 * the cash last — it is what is left over, not something bought.
 */
export function positionsOf(positions: readonly MapPosition[], accountId: string): readonly MapPosition[] {
  const isCash = (position: MapPosition) => (position.name === CASH_POSITION_NAME ? 1 : 0);
  return positions
    .filter((position) => position.accountId === accountId && position.closedOn === null)
    .sort((left, right) => isCash(left) - isCash(right) || left.name.localeCompare(right.name, "he"));
}

/** Whether the Account is updated through Positions rather than by a balance of its own. */
export function hasPositions(account: MapAccount, positions: readonly MapPosition[]): boolean {
  return positionsOf(positions, account.id).length > 0;
}

// --- amounts --------------------------------------------------------------------

/**
 * One typed amount for one Position, in its Account's currency. `contribution` is
 * how much of it was money put in (less money taken out), when a Deposit or a
 * Withdrawal wrote it; a hand-typed amount notes none.
 */
export interface PositionUpdate {
  readonly positionId: string;
  readonly on: CalendarDate;
  readonly amount: Money;
  readonly contribution?: Money | null;
}

export class PositionUpdateRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PositionUpdateRefusedError";
  }
}

/**
 * Validate a typed amount for a Position and date it. The day is the caller's
 * clock, never typed; a second update on the same day replaces the first, which is
 * the storage's rule.
 */
export function recordPositionBalance(
  account: MapAccount,
  position: MapPosition,
  on: CalendarDate,
  amount: Money,
): PositionUpdate {
  if (position.accountId !== account.id) {
    throw new PositionUpdateRefusedError(`${position.name} is not a Position of ${account.name}`);
  }
  if (amount.currency !== account.currency) {
    throw new PositionUpdateRefusedError(
      `${account.name} is held in ${account.currency}; an amount in ${amount.currency} cannot be recorded in it`,
    );
  }
  if (account.closedOn !== null) {
    throw new PositionUpdateRefusedError(`${account.name} is closed; its Positions can no longer change`);
  }
  if (position.closedOn !== null) {
    throw new PositionUpdateRefusedError(`${position.name} was removed; its amount can no longer change`);
  }
  if (compareDates(on, account.openedOn) < 0) {
    throw new PositionUpdateRefusedError(`${account.name} was not open on ${dateKey(on)}`);
  }
  return { positionId: position.id, on, amount };
}
