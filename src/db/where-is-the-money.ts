import { isCurrency, money } from "@/domain/money/money";
import {
  ASSET_CLASS_LABELS,
  type AssetClass,
  type MapAccount,
  buildMapAccount,
  derivedCategory,
  isAssetClass,
  isBucket,
} from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { type CalendarDate, dateKey, parseDateKey } from "@/domain/time/calendar-date";

import { query, withTransaction } from "./client";

/**
 * Reading and writing Where Is The Money (ADR 0007): Accounts in their new shape,
 * and the dated balances beneath them. The domain decides what may be written
 * (src/domain/where-is-the-money); this stores it.
 *
 * Dates are read as `YYYY-MM-DD` text rather than as a Date, so no timezone can
 * move a balance typed on the 4th onto the 3rd.
 *
 * The old `category` column is still written, as the value derived from Bucket and
 * Asset Class, so the old screens keep reading these Accounts until they retire;
 * the trigger on `accounts` holds the same rule for any writer that forgets.
 */

interface MapAccountRow extends Record<string, unknown> {
  id: string;
  name: string;
  currency: string;
  bucket: string;
  asset_class: string;
  person_id: string | null;
  opened_on: string;
  closed_on: string | null;
}

export class MalformedMapRowError extends Error {
  constructor(what: string, detail: string) {
    super(`${what} is malformed: ${detail}`);
    this.name = "MalformedMapRowError";
  }
}

function toMapAccount(row: MapAccountRow): MapAccount {
  if (!isCurrency(row.currency)) throw new MalformedMapRowError(`Account ${row.id}`, `currency ${row.currency}`);
  if (!isBucket(row.bucket)) throw new MalformedMapRowError(`Account ${row.id}`, `bucket ${row.bucket}`);
  if (!isAssetClass(row.asset_class)) {
    throw new MalformedMapRowError(`Account ${row.id}`, `asset class ${row.asset_class}`);
  }
  return buildMapAccount(row.id, {
    name: row.name,
    currency: row.currency,
    bucket: row.bucket,
    assetClass: row.asset_class,
    holderId: row.person_id,
    openedOn: parseDateKey(row.opened_on),
    closedOn: row.closed_on === null ? null : parseDateKey(row.closed_on),
  });
}

/** Every Account, open and closed: a closed one still has a history to answer for. */
export async function loadMapAccounts(): Promise<readonly MapAccount[]> {
  const rows = await query<MapAccountRow>(
    `select id, name, currency, bucket, asset_class, person_id,
            to_char(opened_on, 'YYYY-MM-DD') as opened_on,
            to_char(closed_on, 'YYYY-MM-DD') as closed_on
       from accounts
      order by name`,
  );
  return rows.map(toMapAccount);
}

export async function findMapAccount(id: string): Promise<MapAccount | null> {
  const rows = await query<MapAccountRow>(
    `select id, name, currency, bucket, asset_class, person_id,
            to_char(opened_on, 'YYYY-MM-DD') as opened_on,
            to_char(closed_on, 'YYYY-MM-DD') as closed_on
       from accounts
      where id = $1`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toMapAccount(row);
}

interface BalanceRow extends Record<string, unknown> {
  account_id: string;
  on: string;
  amount_minor: string;
  currency: string;
  contribution_minor: string | null;
}

function minor(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new MalformedMapRowError(what, `amount ${value}`);
  return parsed;
}

function toBalanceUpdate(row: BalanceRow): BalanceUpdate {
  const what = `Balance ${row.account_id}@${row.on}`;
  if (!isCurrency(row.currency)) throw new MalformedMapRowError(what, `currency ${row.currency}`);
  const currency = row.currency;
  return {
    accountId: row.account_id,
    on: parseDateKey(row.on),
    amount: money(minor(row.amount_minor, what), currency),
    contribution:
      row.contribution_minor === null ? null : money(minor(row.contribution_minor, what), currency),
  };
}

/** Every balance ever typed. The history is small — a few rows per Account per month. */
export async function loadBalanceUpdates(): Promise<readonly BalanceUpdate[]> {
  const rows = await query<BalanceRow>(
    `select account_id, to_char("on", 'YYYY-MM-DD') as "on",
            amount_minor::text as amount_minor, currency,
            contribution_minor::text as contribution_minor
       from account_balances`,
  );
  return rows.map(toBalanceUpdate);
}

const UPSERT_BALANCE = `
  insert into account_balances (account_id, "on", amount_minor, currency, contribution_minor)
  values ($1, $2::date, $3, $4, $5)
  on conflict (account_id, "on") do update
    set amount_minor       = excluded.amount_minor,
        currency           = excluded.currency,
        contribution_minor = excluded.contribution_minor`;

function balanceValues(update: BalanceUpdate): unknown[] {
  return [
    update.accountId,
    dateKey(update.on),
    update.amount.minorUnits,
    update.amount.currency,
    update.contribution === null ? null : update.contribution.minorUnits,
  ];
}

/** Write a day's balance. A second update on the same day replaces the first. */
export async function saveBalance(update: BalanceUpdate): Promise<void> {
  await query(UPSERT_BALANCE, balanceValues(update));
}

/** An Account and its first balance arrive together or not at all. */
export async function insertMapAccount(account: MapAccount, opening: BalanceUpdate | null): Promise<void> {
  await withTransaction(async (run) => {
    await run(
      `insert into accounts (id, person_id, name, currency, value_basis, category, asset_kind,
                             opened_on, closed_on, bucket, asset_class)
       values ($1, $2, $3, $4, null, $5, $6, $7::date, $8::date, $9, $10)`,
      [
        account.id,
        account.holderId,
        account.name,
        account.currency,
        derivedCategory(account.bucket, account.assetClass),
        // The old screens' free-text grouping; the Asset Class is the nearest truth.
        ASSET_CLASS_LABELS[account.assetClass],
        dateKey(account.openedOn),
        account.closedOn === null ? null : dateKey(account.closedOn),
        account.bucket,
        account.assetClass,
      ],
    );
    if (opening !== null) await run(UPSERT_BALANCE, balanceValues(opening));
  });
}

export async function renameMapAccount(id: string, name: string): Promise<void> {
  await query(`update accounts set name = $2 where id = $1`, [id, name]);
}

export async function setMapAccountAssetClass(account: MapAccount, assetClass: AssetClass): Promise<void> {
  await query(`update accounts set asset_class = $2, category = $3 where id = $1`, [
    account.id,
    assetClass,
    derivedCategory(account.bucket, assetClass),
  ]);
}

/** Close an Account. The row and every balance beneath it stay. */
export async function closeMapAccount(id: string, on: CalendarDate): Promise<void> {
  await query(`update accounts set closed_on = $2::date where id = $1`, [id, dateKey(on)]);
}

