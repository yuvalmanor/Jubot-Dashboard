import { exchangeRate, isCurrency, money } from "@/domain/money/money";
import {
  ASSET_CLASS_LABELS,
  type AssetClass,
  type MapAccount,
  buildMapAccount,
  derivedCategory,
  isAssetClass,
  isBucket,
} from "@/domain/where-is-the-money/account";
import type { BalanceUpdate, StandingContribution } from "@/domain/where-is-the-money/balance-history";
import type { StoredRate } from "@/domain/where-is-the-money/rate-history";
import {
  type MapPosition,
  type PositionUpdate,
  buildMapPosition,
} from "@/domain/where-is-the-money/position";
import type { Money } from "@/domain/money/money";
import type { Project } from "@/domain/projects/projects";
import { type CalendarDate, dateKey, parseDateKey } from "@/domain/time/calendar-date";

import { type TransactionQuery, query, withTransaction } from "./client";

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
export async function loadMapAccounts(run: TransactionQuery = query): Promise<readonly MapAccount[]> {
  const rows = await run<MapAccountRow>(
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
export async function loadBalanceUpdates(run: TransactionQuery = query): Promise<readonly BalanceUpdate[]> {
  const rows = await run<BalanceRow>(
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

/**
 * An Account, its first balance and — for a pension — its standing monthly
 * Contribution arrive together or not at all.
 */
export async function insertMapAccount(
  account: MapAccount,
  opening: BalanceUpdate | null,
  standing: StandingContribution | null = null,
): Promise<void> {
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
    if (standing !== null) await run(UPSERT_STANDING, standingValues(standing));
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

// --- Positions --------------------------------------------------------------------

interface MapPositionRow extends Record<string, unknown> {
  id: string;
  account_id: string;
  security_id: string | null;
  name: string;
  closed_on: string | null;
}

function toMapPosition(row: MapPositionRow): MapPosition {
  return buildMapPosition(row.id, {
    accountId: row.account_id,
    name: row.name,
    securityId: row.security_id,
    closedOn: row.closed_on === null ? null : parseDateKey(row.closed_on),
  });
}

const POSITION_COLUMNS = `id, account_id, security_id, name, to_char(closed_on, 'YYYY-MM-DD') as closed_on`;

/** Every Position, removed ones included: their amounts are part of the past. */
export async function loadMapPositions(run: TransactionQuery = query): Promise<readonly MapPosition[]> {
  const rows = await run<MapPositionRow>(`select ${POSITION_COLUMNS} from positions`);
  return rows.map(toMapPosition);
}

export async function findMapPosition(id: string): Promise<MapPosition | null> {
  const rows = await query<MapPositionRow>(`select ${POSITION_COLUMNS} from positions where id = $1`, [id]);
  const row = rows[0];
  return row === undefined ? null : toMapPosition(row);
}

interface PositionBalanceRow extends Record<string, unknown> {
  position_id: string;
  on: string;
  amount_minor: string;
  currency: string;
  contribution_minor: string | null;
}

/** Every Position amount, in its Account's currency — which is where the currency is kept. */
export async function loadPositionBalances(run: TransactionQuery = query): Promise<readonly PositionUpdate[]> {
  const rows = await run<PositionBalanceRow>(
    `select b.position_id, to_char(b."on", 'YYYY-MM-DD') as "on",
            b.amount_minor::text as amount_minor, a.currency,
            b.contribution_minor::text as contribution_minor
       from position_balances b
       join positions p on p.id = b.position_id
       join accounts  a on a.id = p.account_id`,
  );
  return rows.map((row) => {
    const what = `Position ${row.position_id}@${row.on}`;
    if (!isCurrency(row.currency)) throw new MalformedMapRowError(what, `currency ${row.currency}`);
    return {
      positionId: row.position_id,
      on: parseDateKey(row.on),
      amount: money(minor(row.amount_minor, what), row.currency),
      contribution:
        row.contribution_minor === null ? null : money(minor(row.contribution_minor, what), row.currency),
    };
  });
}

const UPSERT_POSITION_BALANCE = `
  insert into position_balances (position_id, "on", amount_minor)
  values ($1, $2::date, $3)
  on conflict (position_id, "on") do update set amount_minor = excluded.amount_minor`;

function positionBalanceValues(update: PositionUpdate): unknown[] {
  return [update.positionId, dateKey(update.on), update.amount.minorUnits];
}

/**
 * Write a day's amount for a Position. A second update on the same day replaces the
 * amount and keeps whatever Contribution a Deposit noted on it.
 */
export async function savePositionBalance(update: PositionUpdate): Promise<void> {
  await query(UPSERT_POSITION_BALANCE, positionBalanceValues(update));
}

/** A Position and its first amount arrive together or not at all. */
export async function insertMapPosition(position: MapPosition, opening: PositionUpdate): Promise<void> {
  await withTransaction(async (run) => {
    await run(`insert into positions (id, account_id, security_id, name) values ($1, $2, $3, $4)`, [
      position.id,
      position.accountId,
      position.securityId,
      position.name,
    ]);
    await run(UPSERT_POSITION_BALANCE, positionBalanceValues(opening));
  });
}

/** Remove a Position from its Account. The row and its amounts stay. */
export async function closeMapPosition(id: string, on: CalendarDate): Promise<void> {
  await query(`update positions set closed_on = $2::date where id = $1`, [id, dateKey(on)]);
}

// --- a Project's Total Cost ---------------------------------------------------------

interface TotalCostRow extends Record<string, unknown> {
  id: string;
  total_cost_minor: string | null;
}

/** Each Project's typed Total Cost, in its own currency. A Project with none is absent. */
export async function loadProjectTotalCosts(
  projects: readonly Project[],
  run: TransactionQuery = query,
): Promise<ReadonlyMap<string, Money>> {
  const rows = await run<TotalCostRow>(`select id, total_cost_minor::text as total_cost_minor from projects`);
  const costs = new Map<string, Money>();
  for (const row of rows) {
    if (row.total_cost_minor === null) continue;
    const project = projects.find((candidate) => candidate.id === row.id);
    if (project === undefined) continue;
    costs.set(row.id, money(minor(row.total_cost_minor, `Project ${row.id}`), project.currency));
  }
  return costs;
}

export async function saveProjectTotalCost(projectId: string, amount: Money, run: TransactionQuery = query): Promise<void> {
  await run(`update projects set total_cost_minor = $2 where id = $1`, [projectId, amount.minorUnits]);
}


// --- standing Contributions ---------------------------------------------------------

interface StandingRow extends Record<string, unknown> {
  account_id: string;
  monthly_minor: string;
  currency: string;
  effective_from: string;
}

/** Every standing monthly Contribution, past changes included: a range before a change reads the old amount. */
export async function loadStandingContributions(): Promise<readonly StandingContribution[]> {
  const rows = await query<StandingRow>(
    `select account_id, monthly_minor::text as monthly_minor, currency,
            to_char(effective_from, 'YYYY-MM-DD') as effective_from
       from standing_contributions`,
  );
  return rows.map((row) => {
    const what = `Standing Contribution ${row.account_id}@${row.effective_from}`;
    if (!isCurrency(row.currency)) throw new MalformedMapRowError(what, `currency ${row.currency}`);
    return {
      accountId: row.account_id,
      monthly: money(minor(row.monthly_minor, what), row.currency),
      effectiveFrom: parseDateKey(row.effective_from),
    };
  });
}

const UPSERT_STANDING = `
  insert into standing_contributions (account_id, monthly_minor, currency, effective_from)
  values ($1, $2, $3, $4::date)
  on conflict (account_id, effective_from) do update
    set monthly_minor = excluded.monthly_minor,
        currency      = excluded.currency`;

function standingValues(row: StandingContribution): unknown[] {
  return [row.accountId, row.monthly.minorUnits, row.monthly.currency, dateKey(row.effectiveFrom)];
}

/** Set the monthly amount from a date. A second change from the same date replaces the first. */
export async function saveStandingContribution(row: StandingContribution): Promise<void> {
  await query(UPSERT_STANDING, standingValues(row));
}

// --- rates, by date -----------------------------------------------------------------

interface RateRow extends Record<string, unknown> {
  rate: string;
  as_of: string;
  source: string | null;
}

/** Every stored USD/ILS rate, so a figure for a past date reads at that date's rate. */
export async function loadUsdRateHistory(): Promise<readonly StoredRate[]> {
  const rows = await query<RateRow>(
    `select rate::text as rate, to_char(as_of, 'YYYY-MM-DD') as as_of, source
       from fx_rates
      where base = 'USD' and quote = 'ILS'`,
  );
  return rows.map((row) => ({
    on: parseDateKey(row.as_of),
    rate: exchangeRate("USD", "ILS", Number(row.rate)),
    official: row.source === "boi",
  }));
}
