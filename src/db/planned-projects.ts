import { isCurrency, money } from "@/domain/money/money";
import type { CreatedProject } from "@/domain/projects/create-project";
import {
  type FundingSource,
  type PlannedProject,
  type Release,
  buildPlannedProject,
  isFundingSourceKind,
  isRsuLine,
  projectEarmarksOf,
} from "@/domain/projects/planned-project";
import { SAVINGS_CURRENCY, type SavingsPlan } from "@/domain/savings/savings-plan";
import { type CalendarDate, dateKey } from "@/domain/time/calendar-date";

import { type TransactionQuery, query, withTransaction } from "./client";
import { insertFundingLeg, insertProject, loadProjects } from "./projects";
import { type RsuRecords, insertSale, loadRsuRecords } from "./rsu";
import {
  type PlanMovementState,
  insertMovement,
  insertMovementRow,
  insertSavingsPlanIn,
  loadSavingsMovements,
  loadSavingsPlans,
  writeBalance,
  writeSavingsPlanEdit,
} from "./savings";
import {
  loadBalanceUpdates,
  loadMapAccounts,
  loadMapPositions,
  loadPositionBalances,
  saveProjectTotalCost,
} from "./where-is-the-money";

/**
 * Reading and writing פרויקטים בתכנון: Planned Projects and their Funding Sources.
 * The domain decides every change (src/domain/projects/planned-project.ts); this
 * stores it, each operation in one transaction.
 *
 * Nothing here is read by מיפוי, שווי נטו or the Annual Review — except a
 * fund-withdrawal source, which is an Earmark on the fund's bar and moves no
 * balance.
 */

export class MalformedPlannedProjectRowError extends Error {
  constructor(what: string, detail: string) {
    super(`${what} is malformed: ${detail}`);
    this.name = "MalformedPlannedProjectRowError";
  }
}

function minor(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new MalformedPlannedProjectRowError(what, `amount ${value}`);
  return parsed;
}

// --- Planned Projects -----------------------------------------------------------------

interface ProjectRow extends Record<string, unknown> {
  id: string;
  name: string;
  currency: string;
  required_minor: string;
}

/** Every Planned Project not yet made a Project, oldest first. */
export async function loadPlannedProjects(run: TransactionQuery = query): Promise<readonly PlannedProject[]> {
  const rows = await run<ProjectRow>(
    `select id, name, currency, required_minor::text as required_minor
       from planned_projects
      where project_id is null
      order by created_on, name`,
  );
  return rows.map((row) => {
    const what = `Planned Project ${row.id}`;
    if (!isCurrency(row.currency)) throw new MalformedPlannedProjectRowError(what, `currency ${row.currency}`);
    return buildPlannedProject(row.id, { name: row.name, required: money(minor(row.required_minor, what), row.currency) });
  });
}

export async function insertPlannedProject(project: PlannedProject, createdOn: CalendarDate): Promise<void> {
  await query(
    `insert into planned_projects (id, name, currency, required_minor, created_on) values ($1, $2, $3, $4, $5::date)`,
    [project.id, project.name, project.currency, project.required.minorUnits, dateKey(createdOn)],
  );
}

export async function updatePlannedProject(project: PlannedProject): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `update planned_projects set name = $2, currency = $3, required_minor = $4
      where id = $1 and project_id is null returning id`,
    [project.id, project.name, project.currency, project.required.minorUnits],
  );
  return rows.length > 0;
}

// --- Funding Sources --------------------------------------------------------------

interface SourceRow extends Record<string, unknown> {
  id: string;
  planned_project_id: string;
  kind: string;
  amount_minor: string | null;
  currency: string;
  savings_plan_id: string | null;
  account_id: string | null;
  rsu_line: string | null;
  lender: string | null;
  note: string | null;
}

function toSource(row: SourceRow): FundingSource {
  const what = `Funding Source ${row.id}`;
  if (!isFundingSourceKind(row.kind)) throw new MalformedPlannedProjectRowError(what, `kind ${row.kind}`);
  if (!isCurrency(row.currency)) throw new MalformedPlannedProjectRowError(what, `currency ${row.currency}`);
  const common = { id: row.id, plannedProjectId: row.planned_project_id };
  if (row.kind === "savings_plan") {
    if (row.savings_plan_id === null) throw new MalformedPlannedProjectRowError(what, "no plan");
    return { ...common, kind: "savings_plan", planId: row.savings_plan_id };
  }
  if (row.amount_minor === null) throw new MalformedPlannedProjectRowError(what, "no amount");
  const amount = money(minor(row.amount_minor, what), row.currency);
  switch (row.kind) {
    case "fund_withdrawal":
      if (row.account_id === null) throw new MalformedPlannedProjectRowError(what, "no fund");
      return { ...common, kind: "fund_withdrawal", accountId: row.account_id, amount };
    case "rsu_sale":
      if (!isRsuLine(row.rsu_line)) throw new MalformedPlannedProjectRowError(what, `line ${String(row.rsu_line)}`);
      return { ...common, kind: "rsu_sale", line: row.rsu_line, amount };
    case "loan":
      if (row.lender === null) throw new MalformedPlannedProjectRowError(what, "no lender");
      return { ...common, kind: "loan", lender: row.lender, amount };
    case "other":
      return { ...common, kind: "other", note: row.note, amount };
  }
}

/** Every Funding Source of every Planned Project, in the order they were added. */
export async function loadFundingSources(run: TransactionQuery = query): Promise<readonly FundingSource[]> {
  const rows = await run<SourceRow>(
    `select s.id, s.planned_project_id, s.kind, s.amount_minor::text as amount_minor, s.currency,
            s.savings_plan_id, s.account_id, s.rsu_line, s.lender, s.note
       from funding_sources s
       join planned_projects p on p.id = s.planned_project_id
      where p.project_id is null
      order by s.created_at, s.id`,
  );
  return rows.map(toSource);
}

async function insertSource(run: TransactionQuery, source: FundingSource, currency: string): Promise<void> {
  await run(
    `insert into funding_sources
       (id, planned_project_id, kind, amount_minor, currency, savings_plan_id, account_id, rsu_line, lender, note)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      source.id,
      source.plannedProjectId,
      source.kind,
      source.kind === "savings_plan" ? null : source.amount.minorUnits,
      currency,
      source.kind === "savings_plan" ? source.planId : null,
      source.kind === "fund_withdrawal" ? source.accountId : null,
      source.kind === "rsu_sale" ? source.line : null,
      source.kind === "loan" ? source.lender : null,
      source.kind === "other" ? source.note : null,
    ],
  );
}

/** What a source write is handed, read inside its transaction. */
export interface SourceState extends Omit<PlanMovementState, "projects" | "totalCosts"> {
  readonly projects: readonly PlannedProject[];
  readonly sources: readonly FundingSource[];
}

/**
 * Every source write runs under the movements lock an assignment of פנוי and a
 * Withdrawal take, so a fund's פנוי is never claimed twice by a plan and a Project
 * at once.
 */
async function sourceState(run: TransactionQuery): Promise<SourceState> {
  await run(`lock table savings_movements in share row exclusive mode`);
  await run(`lock table funding_sources in share row exclusive mode`);
  const sources = await loadFundingSources(run);
  const [updates, positions, positionUpdates] = [
    await loadBalanceUpdates(run),
    await loadMapPositions(run),
    await loadPositionBalances(run),
  ];
  return {
    projects: await loadPlannedProjects(run),
    sources,
    plans: await loadSavingsPlans(run),
    movements: await loadSavingsMovements(run),
    projectEarmarks: projectEarmarksOf(sources),
    balances: { updates, positions: { positions, updates: positionUpdates } },
  };
}

/** A source of any kind but a Savings Plan, added or replaced. */
export async function writeFundingSource(decide: (state: SourceState) => FundingSource): Promise<FundingSource> {
  return withTransaction(async (run) => {
    const source = decide(await sourceState(run));
    if (source.kind === "savings_plan") throw new Error("A Savings Plan source is written with its plan");
    await run(`delete from funding_sources where id = $1`, [source.id]);
    await insertSource(run, source, source.amount.currency);
    return source;
  });
}

/** A Savings Plan source and the plan it creates arrive together or not at all. */
export async function insertPlanSource(
  decide: (state: SourceState) => { readonly plan: SavingsPlan; readonly source: FundingSource },
  createdOn: CalendarDate,
): Promise<SavingsPlan> {
  return withTransaction(async (run) => {
    const { plan, source } = decide(await sourceState(run));
    await insertSavingsPlanIn(run, plan, createdOn);
    await insertSource(run, source, SAVINGS_CURRENCY);
    return plan;
  });
}

/** A Savings Plan source edited from the Project's page: the plan is what changes. */
export async function updatePlanSource(
  decide: (state: SourceState) => SavingsPlan,
): Promise<SavingsPlan> {
  return withTransaction(async (run) => {
    const plan = decide(await sourceState(run));
    await writeSavingsPlanEdit(run, plan);
    return plan;
  });
}

/**
 * Remove sources — one, or a whole Planned Project's — and unlink the plans the
 * domain unlinked. A fund's Earmark is the source itself, so it goes with it.
 * `deleteProject` drops the Planned Project too.
 */
export async function writeRelease(
  decide: (state: SourceState) => Release,
  deleteProject: string | null = null,
): Promise<Release> {
  return withTransaction(async (run) => {
    const release = decide(await sourceState(run));
    if (release.sourceIds.length > 0) {
      await run(`delete from funding_sources where id = any($1::uuid[])`, [release.sourceIds]);
    }
    for (const plan of release.unlinkedPlans) {
      await run(`update savings_plans set planned_project_id = null where id = $1`, [plan.id]);
    }
    if (deleteProject !== null) {
      await run(`delete from planned_projects where id = $1 and project_id is null`, [deleteProject]);
    }
    return release;
  });
}

// --- צור פרויקט ---------------------------------------------------------------------------

/** What צור פרויקט is decided over, all read inside its transaction. */
export interface CreateState extends SourceState {
  readonly accounts: Awaited<ReturnType<typeof loadMapAccounts>>;
  readonly projectNames: readonly string[];
  readonly rsu: RsuRecords;
}

/**
 * Write a Planned Project's צור פרויקט in one transaction: the Project and its Total
 * Cost, its Funding Legs, the funds' rows on מיפוי, a confirmed plan's Withdrawal,
 * the RSU sales, and the links — every plan the Planned Project had now points at
 * the Project, and the Planned Project records the Project it became, which takes it
 * out of "בתכנון" and its fund Earmarks off the bars. Everything is read under the
 * locks a source write, a Withdrawal and an RSU sale take, so a double tap creates
 * nothing twice: the second finds no Planned Project left to create.
 */
export async function writeCreatedProject(decide: (state: CreateState) => CreatedProject): Promise<CreatedProject> {
  return withTransaction(async (run) => {
    const sources = await sourceState(run);
    await run(`lock table rsu_sales in share row exclusive mode`);
    await run(`lock table projects in share row exclusive mode`);
    const rsu = await loadRsuRecords(run);
    const created = decide({
      ...sources,
      accounts: await loadMapAccounts(run),
      projectNames: (await loadProjects(run)).map((project) => project.name),
      rsu,
    });
    const open = await run<{ id: string }>(
      `select id from planned_projects where id = $1 and project_id is null for update`,
      [created.plannedProjectId],
    );
    if (open.length === 0) throw new Error("הפרויקט כבר נוצר");

    await insertProject(created.project.id, created.project, run);
    await saveProjectTotalCost(created.project.id, created.totalCost, run);
    for (const leg of created.legs) await insertFundingLeg(leg.id, leg, created.project, run);
    for (const update of created.balances) await writeBalance(run, update);
    for (const movement of created.movements) await insertMovement(run, movement);
    for (const { movementId, row } of created.movementRows) await insertMovementRow(run, movementId, row);
    for (const archived of created.archived) {
      await run(`update savings_plans set archived_on = $2::date where id = $1 and archived_on is null`, [
        archived.planId,
        dateKey(archived.on),
      ]);
    }
    for (const sale of created.sales) {
      const vest = rsu.vests.find((candidate) => candidate.id === sale.vestId);
      if (vest === undefined) throw new Error(`No vest ${sale.vestId}`);
      await insertSale(sale.id, sale, vest, run);
    }
    if (created.linkedPlanIds.length > 0) {
      await run(`update savings_plans set project_id = $2 where id = any($1::uuid[])`, [created.linkedPlanIds, created.project.id]);
    }
    await run(`update planned_projects set project_id = $2 where id = $1`, [created.plannedProjectId, created.project.id]);
    return created;
  });
}
