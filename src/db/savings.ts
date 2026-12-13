import { type Money, isCurrency, money } from "@/domain/money/money";
import type { FundingLeg, Project } from "@/domain/projects/projects";
import { projectEarmarksOf } from "@/domain/projects/planned-project";
import type {
  BalanceState,
  DepositOutcome,
  Holder,
  MovementRow,
  RecordedDeposit,
  UndoOutcome,
} from "@/domain/savings/deposit";
import type { ProjectEarmark } from "@/domain/savings/earmarks";
import {
  SAVINGS_CURRENCY,
  type SavingsMovement,
  type SavingsPlan,
  buildSavingsPlan,
  isMovementKind,
} from "@/domain/savings/savings-plan";
import { type CalendarDate, dateKey, firstDayOf, monthContaining, parseDateKey } from "@/domain/time/calendar-date";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import type { PositionUpdate } from "@/domain/where-is-the-money/position";

import { type TransactionQuery, query, withTransaction } from "./client";
import { loadFundingSources } from "./planned-projects";
import { insertFundingLeg, loadProjects } from "./projects";
import {
  loadBalanceUpdates,
  loadMapPositions,
  loadPositionBalances,
  loadProjectTotalCosts,
  saveProjectTotalCost,
} from "./where-is-the-money";

/**
 * Reading and writing חסכונות (ADR 0008): Savings Plans, their movements, and the
 * dated balances a Deposit moves. The domain decides every change
 * (src/domain/savings); this stores it, each operation in one transaction.
 *
 * A Deposit writes `account_balances` and `position_balances` — the same dated
 * rows a hand update writes — and never `entries`.
 */

export class MalformedSavingsRowError extends Error {
  constructor(what: string, detail: string) {
    super(`${what} is malformed: ${detail}`);
    this.name = "MalformedSavingsRowError";
  }
}

function minor(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new MalformedSavingsRowError(what, `amount ${value}`);
  return parsed;
}

// --- the עו"ש, configured once -----------------------------------------------------

const SOURCE_ACCOUNT_KEY = "savings.source_account_id";

/** The Account every Deposit comes out of, or null until the household names it. */
export async function loadSourceAccountId(): Promise<string | null> {
  const rows = await query<{ value: string }>(`select value from settings where key = $1`, [SOURCE_ACCOUNT_KEY]);
  return rows[0]?.value ?? null;
}

export async function saveSourceAccountId(accountId: string): Promise<void> {
  await query(
    `insert into settings (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [SOURCE_ACCOUNT_KEY, accountId],
  );
}

// --- plans ----------------------------------------------------------------------------

interface PlanRow extends Record<string, unknown> {
  id: string;
  name: string;
  monthly_minor: string | null;
  currency: string;
  target_minor: string | null;
  months: number | null;
  start_month: string;
  archived_on: string | null;
  account_id: string | null;
  account_ids: string[] | null;
  planned_project_id: string | null;
  project_id: string | null;
}

/** Every plan, archived ones included, oldest first. */
export async function loadSavingsPlans(run: TransactionQuery = query): Promise<readonly SavingsPlan[]> {
  const rows = await run<PlanRow>(
    `select p.id, p.name, p.monthly_minor::text as monthly_minor, p.currency,
            p.target_minor::text as target_minor, p.months,
            to_char(p.start_month, 'YYYY-MM-DD') as start_month,
            to_char(p.archived_on, 'YYYY-MM-DD') as archived_on,
            p.planned_project_id, p.project_id,
            a.account_id,
            (select array_agg(o.account_id::text order by o.is_default desc, o.account_id)
               from savings_plan_accounts o where o.plan_id = p.id) as account_ids
       from savings_plans p
       left join savings_plan_accounts a on a.plan_id = p.id and a.is_default
      order by p.created_on, p.name`,
  );
  return rows.map((row) => {
    const what = `Savings Plan ${row.id}`;
    if (!isCurrency(row.currency)) throw new MalformedSavingsRowError(what, `currency ${row.currency}`);
    if (row.account_id === null) throw new MalformedSavingsRowError(what, "no default Account");
    const currency = row.currency;
    return buildSavingsPlan(row.id, {
      name: row.name,
      monthly: row.monthly_minor === null ? null : money(minor(row.monthly_minor, what), currency),
      target: row.target_minor === null ? null : money(minor(row.target_minor, what), currency),
      months: row.months,
      startMonth: monthContaining(parseDateKey(row.start_month)),
      accountId: row.account_id,
      accountIds: row.account_ids ?? [],
      archivedOn: row.archived_on === null ? null : parseDateKey(row.archived_on),
      plannedProjectId: row.planned_project_id,
      projectId: row.project_id,
    });
  });
}

async function writePlanAccounts(run: TransactionQuery, plan: SavingsPlan): Promise<void> {
  await run(`delete from savings_plan_accounts where plan_id = $1`, [plan.id]);
  for (const accountId of plan.accountIds) {
    await run(`insert into savings_plan_accounts (plan_id, account_id, is_default) values ($1, $2, $3)`, [
      plan.id,
      accountId,
      accountId === plan.defaultAccountId,
    ]);
  }
}

export async function insertMovement(run: TransactionQuery, movement: SavingsMovement): Promise<void> {
  await run(
    `insert into savings_movements (id, plan_id, kind, account_id, "on", amount_minor, currency)
     values ($1, $2, $3, $4, $5::date, $6, $7)`,
    [
      movement.id,
      movement.planId,
      movement.kind,
      movement.accountId,
      dateKey(movement.on),
      movement.amount.minorUnits,
      movement.amount.currency,
    ],
  );
}

/** Write a plan, its Accounts and its opening figure inside a transaction the caller holds. */
export async function insertSavingsPlanIn(
  run: TransactionQuery,
  plan: SavingsPlan,
  createdOn: CalendarDate,
  movements: readonly SavingsMovement[] = [],
): Promise<void> {
  await run(
    `insert into savings_plans
       (id, name, monthly_minor, currency, target_minor, months, start_month, created_on, planned_project_id)
     values ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9)`,
    [
      plan.id,
      plan.name,
      plan.monthly?.minorUnits ?? null,
      SAVINGS_CURRENCY,
      plan.target?.minorUnits ?? null,
      plan.months,
      dateKey(firstDayOf(plan.startMonth)),
      dateKey(createdOn),
      plan.plannedProjectId,
    ],
  );
  await writePlanAccounts(run, plan);
  for (const movement of movements) await insertMovement(run, movement);
}

/** A plan, its Accounts and its opening figure arrive together or not at all. */
export async function insertSavingsPlan(
  plan: SavingsPlan,
  createdOn: CalendarDate,
  movements: readonly SavingsMovement[] = [],
): Promise<void> {
  await withTransaction((run) => insertSavingsPlanIn(run, plan, createdOn, movements));
}

/**
 * An edit: the plan's own fields and its Accounts. Its movements are never touched.
 * The plan is read inside the transaction and handed to `decide` with the
 * movements, so a fund that just received money cannot be dropped by a stale page.
 */
export async function updateSavingsPlan(
  planId: string,
  decide: (plan: SavingsPlan, movements: readonly SavingsMovement[]) => SavingsPlan,
): Promise<SavingsPlan | null> {
  return withTransaction(async (run) => {
    const plan = (await loadSavingsPlans(run)).find((candidate) => candidate.id === planId);
    if (plan === undefined) return null;
    const edited = decide(plan, await loadSavingsMovements(run));
    await writeSavingsPlanEdit(run, edited);
    return edited;
  });
}

/** A plan's own fields and its Accounts, inside a transaction the caller holds. */
export async function writeSavingsPlanEdit(run: TransactionQuery, edited: SavingsPlan): Promise<void> {
  await run(
    `update savings_plans
        set name = $2, monthly_minor = $3, target_minor = $4, months = $5
      where id = $1`,
    [edited.id, edited.name, edited.monthly?.minorUnits ?? null, edited.target?.minorUnits ?? null, edited.months],
  );
  await writePlanAccounts(run, edited);
}

/**
 * Delete a plan, its Accounts and its movements. The dated balances its Deposits and
 * Withdrawals wrote stay: that money really moved, so it stays in the fund, no
 * longer any plan's. Taken under the movements lock, so it never
 * interleaves with an assignment or a Withdrawal reading the same Earmarks.
 */
export async function deleteSavingsPlan(planId: string): Promise<boolean> {
  return withTransaction(async (run) => {
    await run(`lock table savings_movements in share row exclusive mode`);
    const deleted = await run<{ id: string }>(`delete from savings_plans where id = $1 returning id`, [planId]);
    return deleted.length > 0;
  });
}

// --- movements ------------------------------------------------------------------------

interface MovementDbRow extends Record<string, unknown> {
  id: string;
  plan_id: string;
  kind: string;
  account_id: string;
  on: string;
  amount_minor: string;
  currency: string;
  source_account_id: string | null;
  source_before_minor: string | null;
}

interface MovementRowDbRow extends Record<string, unknown> {
  movement_id: string;
  holder_kind: string;
  holder_id: string;
  on: string;
  amount_minor: string;
  row_created: boolean;
}

const MOVEMENT_COLUMNS = `id, plan_id, kind, account_id, to_char("on", 'YYYY-MM-DD') as "on",
       amount_minor::text as amount_minor, currency, source_account_id,
       source_before_minor::text as source_before_minor`;

function toMovement(row: MovementDbRow): SavingsMovement {
  const what = `Savings movement ${row.id}`;
  if (!isCurrency(row.currency)) throw new MalformedSavingsRowError(what, `currency ${row.currency}`);
  if (!isMovementKind(row.kind)) throw new MalformedSavingsRowError(what, `kind ${row.kind}`);
  return {
    id: row.id,
    planId: row.plan_id,
    kind: row.kind,
    accountId: row.account_id,
    on: parseDateKey(row.on),
    amount: money(minor(row.amount_minor, what), row.currency),
  };
}

function toDeposit(row: MovementDbRow, touched: readonly MovementRowDbRow[]): RecordedDeposit {
  const movement = toMovement(row);
  const what = `Deposit ${row.id}`;
  if (row.source_account_id === null || row.source_before_minor === null) {
    throw new MalformedSavingsRowError(what, "no source Account");
  }
  const currency = movement.amount.currency;
  return {
    movement,
    sourceAccountId: row.source_account_id,
    sourceBefore: money(minor(row.source_before_minor, what), currency),
    rows: touched
      .filter((candidate) => candidate.movement_id === row.id)
      .map((candidate): MovementRow => {
        if (candidate.holder_kind !== "account" && candidate.holder_kind !== "position") {
          throw new MalformedSavingsRowError(what, `holder ${candidate.holder_kind}`);
        }
        return {
          holder: { kind: candidate.holder_kind, id: candidate.holder_id },
          on: parseDateKey(candidate.on),
          amount: money(minor(candidate.amount_minor, what), currency),
          rowCreated: candidate.row_created,
        };
      }),
  };
}

/** Every movement of every plan, oldest first. */
export async function loadSavingsMovements(run: TransactionQuery = query): Promise<readonly SavingsMovement[]> {
  const rows = await run<MovementDbRow>(`select ${MOVEMENT_COLUMNS} from savings_movements order by "on", created_at`);
  return rows.map(toMovement);
}

async function depositsWhere(run: TransactionQuery, where: string, values: readonly unknown[]): Promise<RecordedDeposit[]> {
  const rows = await run<MovementDbRow>(
    `select ${MOVEMENT_COLUMNS} from savings_movements where kind = 'deposit' ${where} order by "on", created_at`,
    values,
  );
  if (rows.length === 0) return [];
  const touched = await run<MovementRowDbRow>(
    `select movement_id, holder_kind, holder_id::text as holder_id, to_char("on", 'YYYY-MM-DD') as "on",
            amount_minor::text as amount_minor, row_created
       from savings_movement_rows
      where movement_id = any($1::uuid[])`,
    [rows.map((row) => row.id)],
  );
  return rows.map((row) => toDeposit(row, touched));
}

/** Every Deposit with what it did to the balances, oldest first. */
export async function loadDeposits(): Promise<readonly RecordedDeposit[]> {
  return depositsWhere(query, "", []);
}

// --- writing a Deposit, and undoing one ----------------------------------------------

async function loadBalanceState(run: TransactionQuery): Promise<BalanceState> {
  const [updates, positions, positionUpdates] = [
    await loadBalanceUpdates(run),
    await loadMapPositions(run),
    await loadPositionBalances(run),
  ];
  return { updates, positions: { positions, updates: positionUpdates } };
}

const UPSERT_BALANCE = `
  insert into account_balances (account_id, "on", amount_minor, currency, contribution_minor)
  values ($1, $2::date, $3, $4, $5)
  on conflict (account_id, "on") do update
    set amount_minor       = excluded.amount_minor,
        currency           = excluded.currency,
        contribution_minor = excluded.contribution_minor`;

const UPSERT_POSITION_BALANCE = `
  insert into position_balances (position_id, "on", amount_minor, contribution_minor)
  values ($1, $2::date, $3, $4)
  on conflict (position_id, "on") do update
    set amount_minor       = excluded.amount_minor,
        contribution_minor = excluded.contribution_minor`;

export async function writeBalance(run: TransactionQuery, update: BalanceUpdate): Promise<void> {
  await run(UPSERT_BALANCE, [
    update.accountId,
    dateKey(update.on),
    update.amount.minorUnits,
    update.amount.currency,
    update.contribution?.minorUnits ?? null,
  ]);
}

async function writePositionBalance(run: TransactionQuery, update: PositionUpdate): Promise<void> {
  await run(UPSERT_POSITION_BALANCE, [
    update.positionId,
    dateKey(update.on),
    update.amount.minorUnits,
    update.contribution?.minorUnits ?? null,
  ]);
}

/**
 * Write one or more Deposits in one transaction. The balances are read inside it
 * and handed to `decide`, which returns every Deposit's outcome — each computed
 * over what the one before it left — so the last write is never a stale one. A
 * refusal from the domain rolls everything back.
 */
export async function writeDeposits(
  decide: (state: BalanceState) => readonly DepositOutcome[],
): Promise<readonly DepositOutcome[]> {
  return withTransaction(async (run) => {
    const outcomes = decide(await loadBalanceState(run));
    for (const outcome of outcomes) {
      for (const position of outcome.newPositions) {
        await run(`insert into positions (id, account_id, security_id, name) values ($1, $2, $3, $4)`, [
          position.id,
          position.accountId,
          position.securityId,
          position.name,
        ]);
      }
      for (const update of outcome.balances) await writeBalance(run, update);
      for (const update of outcome.positionBalances) await writePositionBalance(run, update);

      const { movement } = outcome.deposit;
      await run(
        `insert into savings_movements
           (id, plan_id, kind, account_id, "on", amount_minor, currency, source_account_id, source_before_minor)
         values ($1, $2, 'deposit', $3, $4::date, $5, $6, $7, $8)`,
        [
          movement.id,
          movement.planId,
          movement.accountId,
          dateKey(movement.on),
          movement.amount.minorUnits,
          movement.amount.currency,
          outcome.deposit.sourceAccountId,
          outcome.deposit.sourceBefore.minorUnits,
        ],
      );
      for (const touched of outcome.deposit.rows) {
        await run(
          `insert into savings_movement_rows (movement_id, holder_kind, holder_id, "on", amount_minor, row_created)
           values ($1, $2, $3, $4::date, $5, $6)`,
          [movement.id, touched.holder.kind, touched.holder.id, dateKey(touched.on), touched.amount.minorUnits, touched.rowCreated],
        );
      }
    }
    return outcomes;
  });
}

async function handOver(run: TransactionQuery, movementId: string, holder: Holder, on: CalendarDate): Promise<void> {
  await run(
    `update savings_movement_rows set row_created = true
      where (movement_id, holder_kind, holder_id) = (
              select movement_id, holder_kind, holder_id from savings_movement_rows
               where holder_kind = $2 and holder_id = $3 and "on" = $4::date and movement_id <> $1
               order by movement_id
               limit 1)`,
    [movementId, holder.kind, holder.id, dateKey(on)],
  );
}

/**
 * Undo one Deposit in one transaction: the Deposit and the balances are read inside
 * it and handed to `decide`, which returns every change or refuses.
 */
export async function undoStoredDeposit(
  movementId: string,
  decide: (deposit: RecordedDeposit, state: BalanceState, movements: readonly SavingsMovement[]) => UndoOutcome,
): Promise<RecordedDeposit | null> {
  return withTransaction(async (run) => {
    const [recorded] = await depositsWhere(run, "and id = $1", [movementId]);
    if (recorded === undefined) return null;
    const outcome = decide(recorded, await loadBalanceState(run), await loadSavingsMovements(run));

    for (const update of outcome.balances) await writeBalance(run, update);
    for (const update of outcome.positionBalances) await writePositionBalance(run, update);
    for (const gone of outcome.balanceDeletes) {
      await run(`delete from account_balances where account_id = $1 and "on" = $2::date`, [gone.accountId, dateKey(gone.on)]);
    }
    for (const gone of outcome.positionDeletes) {
      await run(`delete from position_balances where position_id = $1 and "on" = $2::date`, [gone.positionId, dateKey(gone.on)]);
    }
    for (const handed of outcome.handOvers) await handOver(run, outcome.movementId, handed.holder, handed.on);
    await run(`delete from savings_movements where id = $1`, [outcome.movementId]);
    return recorded;
  });
}

// --- assignments of פנוי and Withdrawals ---------------------------------------------

/** What a movement did to one balance row, so undo knows whether the row is its own. */
export async function insertMovementRow(run: TransactionQuery, movementId: string, row: MovementRow): Promise<void> {
  await run(
    `insert into savings_movement_rows (movement_id, holder_kind, holder_id, "on", amount_minor, row_created)
     values ($1, $2, $3, $4::date, $5, $6)`,
    [movementId, row.holder.kind, row.holder.id, dateKey(row.on), row.amount.minorUnits, row.rowCreated],
  );
}

/** Everything one assignment or Withdrawal changes, as the domain decided it. */
export interface PlanMovementWrite {
  readonly movements: readonly SavingsMovement[];
  /** What each movement did to a balance row: a Withdrawal's, never an assignment's. */
  readonly rows: readonly { readonly movementId: string; readonly row: MovementRow }[];
  readonly balances: readonly BalanceUpdate[];
  /** A Withdrawal moves its plan to the archive. */
  readonly archive: { readonly planId: string; readonly on: CalendarDate } | null;
  /** A linked plan's Withdrawal: the Funding Leg it became, and the Project's new Total Cost. */
  readonly intoProject?: { readonly project: Project; readonly leg: FundingLeg | null; readonly totalCost: Money } | null;
}

/** What `decide` is handed: the plans, their movements, the Planned Projects' Earmarks and the balances, all read inside the transaction. */
export interface PlanMovementState {
  readonly plans: readonly SavingsPlan[];
  readonly movements: readonly SavingsMovement[];
  readonly projectEarmarks: readonly ProjectEarmark[];
  readonly balances: BalanceState;
  /** The Projects, and each one's Total Cost: what a linked plan's Withdrawal pays into. */
  readonly projects: readonly Project[];
  readonly totalCosts: ReadonlyMap<string, Money>;
}

/**
 * Write an assignment of פנוי or a Withdrawal in one transaction. Everything the
 * domain reads — פנוי, the Earmarks, the balances — is read inside it, so a double
 * tap can never assign the same פנוי twice. A refusal rolls everything back.
 */
export async function writePlanMovements(decide: (state: PlanMovementState) => PlanMovementWrite): Promise<PlanMovementWrite> {
  return withTransaction(async (run) => {
    await run(`lock table savings_movements in share row exclusive mode`);
    const projects = await loadProjects(run);
    const write = decide({
      plans: await loadSavingsPlans(run),
      movements: await loadSavingsMovements(run),
      projectEarmarks: projectEarmarksOf(await loadFundingSources(run)),
      balances: await loadBalanceState(run),
      projects,
      totalCosts: await loadProjectTotalCosts(projects, run),
    });
    for (const update of write.balances) await writeBalance(run, update);
    for (const movement of write.movements) await insertMovement(run, movement);
    for (const { movementId, row } of write.rows) await insertMovementRow(run, movementId, row);
    if (write.archive !== null) {
      await run(`update savings_plans set archived_on = $2::date where id = $1 and archived_on is null`, [
        write.archive.planId,
        dateKey(write.archive.on),
      ]);
    }
    if (write.intoProject !== undefined && write.intoProject !== null) {
      const { project, leg, totalCost } = write.intoProject;
      if (leg !== null) await insertFundingLeg(leg.id, leg, project, run);
      await saveProjectTotalCost(project.id, totalCost, run);
    }
    return write;
  });
}
