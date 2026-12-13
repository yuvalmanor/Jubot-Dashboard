"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { loadProjects } from "@/db/projects";
import {
  deleteSavingsPlan,
  insertSavingsPlan,
  loadSavingsMovements,
  loadSavingsPlans,
  loadSourceAccountId,
  saveSourceAccountId,
  undoStoredDeposit,
  updateSavingsPlan,
  writeDeposits,
  writePlanMovements,
} from "@/db/savings";
import { loadHouseholdSettings } from "@/db/settings";
import {
  findMapAccount,
  loadBalanceUpdates,
  loadMapAccounts,
  loadMapPositions,
  saveBalance,
} from "@/db/where-is-the-money";
import { type ExchangeRate, InvalidMoneyError, type Money, exchangeRate, format, parseMoneyInput } from "@/domain/money/money";
import {
  type BalanceState,
  type DepositOutcome,
  DepositRefusedError,
  type PendingRow,
  type PositionDeposit,
  afterDeposit,
  deposit,
  rowsToConfirm,
  undoDeposit,
} from "@/domain/savings/deposit";
import { EarmarkRefusedError, assignFree, earmarksIn, fundBreakdown } from "@/domain/savings/earmarks";
import {
  InvalidSavingsPlanError,
  type OpeningFigure,
  SAVINGS_CURRENCY,
  type SavingsMovement,
  type SavingsPlan,
  createSavingsPlan,
  depositAccountOf,
  editSavingsPlan,
  extendSavingsPlan,
  isArchived,
  planStatus,
} from "@/domain/savings/savings-plan";
import { type FundWithdrawal, WithdrawalRefusedError, withdraw } from "@/domain/savings/withdrawal";
import { dateOf, datesEqual, monthContaining } from "@/domain/time/calendar-date";
import { tryParseMonthKey } from "@/domain/time/calendar-month";
import { balanceOn } from "@/domain/where-is-the-money/balance-history";
import { BalanceUpdateRefusedError, recordBalance } from "@/domain/where-is-the-money/balance-history";
import { InvalidMapPositionError, buildMapPosition, positionsOf } from "@/domain/where-is-the-money/position";
import { requireHouseholdEmail } from "@/session";

import { checkPlanAccounts, planAccounts, sourceCandidates } from "./eligible";

/**
 * Every write on חסכונות. Either Person may write any of it, and every date is
 * today's, never typed. A Deposit and its undo each go through the domain and are
 * written in one transaction (src/db/savings.ts).
 */

const PAGE = "/savings";

export type SavingsErrorCode = "bad-plan" | "bad-amount" | "refused" | "failed";

function readText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function backTo(params: Record<string, string>, page = PAGE): never {
  const search = new URLSearchParams(params).toString();
  redirect((search.length === 0 ? page : `${page}?${search}`) as Route);
}

function revalidateAll(): void {
  revalidatePath(PAGE, "layout");
  revalidatePath("/where-is-the-money");
}

function failureOf(error: unknown): { error: SavingsErrorCode; detail: string } {
  if (error instanceof InvalidSavingsPlanError) return { error: "bad-plan", detail: error.message };
  if (error instanceof InvalidMoneyError) return { error: "bad-amount", detail: "זה אינו סכום. לדוגמה: 12,500" };
  if (error instanceof DepositRefusedError) return { error: "refused", detail: error.message };
  if (error instanceof BalanceUpdateRefusedError) return { error: "refused", detail: error.message };
  if (error instanceof InvalidMapPositionError) return { error: "refused", detail: error.message };
  if (error instanceof EarmarkRefusedError) return { error: "refused", detail: error.message };
  if (error instanceof WithdrawalRefusedError) return { error: "refused", detail: error.message };
  return { error: "failed", detail: error instanceof Error ? error.message : String(error) };
}

async function carriedContext() {
  const [accounts, positions, projects, settings, sourceAccountId] = await Promise.all([
    loadMapAccounts(),
    loadMapPositions(),
    loadProjects(),
    loadHouseholdSettings(),
    loadSourceAccountId(),
  ]);
  return { accounts, positions, projects, rsuAccountId: settings.rsuAccountId, sourceAccountId };
}

// --- the עו"ש, once -------------------------------------------------------------------

export async function setSourceAccount(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  const context = await carriedContext();
  const accountId = readText(form, "accountId");
  if (!sourceCandidates(context).some((account) => account.id === accountId)) {
    backTo({ error: "refused", detail: 'העו"ש הוא חשבון שקלי פתוח בקבוצת נזילות, בלי החזקות' });
  }
  await saveSourceAccountId(accountId);
  revalidatePath(PAGE);
  backTo({ done: "source" });
}

/**
 * Step 1: the עו"ש's balance, typed before the transfers. The same dated row an
 * update on מיפוי writes; a Contribution a Deposit already noted on today's row
 * stays on it.
 */
export async function updateSourceBalance(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  try {
    const sourceAccountId = await loadSourceAccountId();
    const source = sourceAccountId === null ? null : await findMapAccount(sourceAccountId);
    if (source === null) throw new DepositRefusedError('יש לבחור קודם את העו"ש');
    const amount = parseMoneyInput(readText(form, "amount"), source.currency);
    if (amount === null) throw new InvalidMoneyError("יש להקליד סכום");
    const today = dateOf(new Date());
    const [updates, positions] = await Promise.all([loadBalanceUpdates(), loadMapPositions()]);
    const typedToday = updates.find((update) => update.accountId === source.id && datesEqual(update.on, today));
    await saveBalance(recordBalance(source, today, amount, typedToday?.contribution ?? null, positions));
  } catch (error) {
    backTo(failureOf(error));
  }
  revalidateAll();
  backTo({ done: "source-balance" });
}

// --- plans ----------------------------------------------------------------------------

/**
 * What a write from one of the plan dialogs answers. A dialog keeps what was typed
 * and shows the reason under it, so these never redirect; on success the page
 * re-renders and the dialog closes with `message` as its toast.
 */
export type PlanActionResult = { readonly ok: true; readonly message: string } | { readonly ok: false; readonly message: string };

function refusal(error: unknown): PlanActionResult {
  const { error: code, detail } = failureOf(error);
  return { ok: false, message: code === "failed" ? `הפעולה נכשלה: ${detail}` : detail };
}

function optionalMoney(form: FormData, name: string): Money | null {
  return parseMoneyInput(readText(form, name), SAVINGS_CURRENCY);
}

function readMonths(form: FormData): number | null {
  const text = readText(form, "months").trim();
  return text.length === 0 ? null : Number(text);
}

/** The "כבר נחסך" rows: an amount and the fund it sits in, one pair per row. */
function readOpenings(form: FormData): OpeningFigure[] {
  const amounts = form.getAll("openingAmount");
  const funds = form.getAll("openingAccount");
  const openings: OpeningFigure[] = [];
  amounts.forEach((value, index) => {
    if (typeof value !== "string" || value.trim().length === 0) return;
    const amount = parseMoneyInput(value, SAVINGS_CURRENCY);
    if (amount === null) throw new InvalidMoneyError(value);
    const accountId = funds[index];
    if (typeof accountId !== "string" || accountId.length === 0) throw new InvalidSavingsPlanError("יש לבחור את הקרן שבה הכסף נמצא");
    openings.push({ id: crypto.randomUUID(), accountId, amount });
  });
  return openings;
}

/**
 * A new plan. Every field but the name is optional. It starts this month, unless a
 * plan without a target names the month it really began. What was already saved is
 * given per fund; the Deposits go into `depositAccountId`, or — when none is named,
 * as for a plan already whole — into the first fund that already holds its money.
 */
export async function createPlanAction(form: FormData): Promise<PlanActionResult> {
  await requireHouseholdEmail();
  try {
    const context = await carriedContext();
    const openings = readOpenings(form);
    const named = readText(form, "depositAccountId");
    const accountId = named.length > 0 ? named : (openings[0]?.accountId ?? "");
    if (accountId.length === 0) throw new InvalidSavingsPlanError("יש לבחור קרן");
    const all = [accountId, ...openings.map((opening) => opening.accountId).filter((id) => id !== accountId)];
    checkPlanAccounts(context, all);
    const today = dateOf(new Date());
    const target = optionalMoney(form, "target");
    const startText = target === null ? readText(form, "startMonth").trim() : "";
    const startMonth = startText.length === 0 ? monthContaining(today) : tryParseMonthKey(startText);
    if (startMonth === null) throw new InvalidSavingsPlanError("חודש ההתחלה אינו תקין");
    const created = createSavingsPlan(
      crypto.randomUUID(),
      { name: readText(form, "name"), monthly: optionalMoney(form, "monthly"), target, months: readMonths(form), startMonth, accountId },
      today,
      openings,
    );
    await insertSavingsPlan(created.plan, today, created.movements);
    revalidateAll();
    return { ok: true, message: `נוצרה תוכנית: ${created.plan.name}` };
  } catch (error) {
    return refusal(error);
  }
}

/** Edit a plan: its name, amounts, period and funds. Past movements stay as recorded. */
export async function updatePlanAction(planId: string, form: FormData): Promise<PlanActionResult> {
  await requireHouseholdEmail();
  try {
    const context = await carriedContext();
    const accountIds = form.getAll("accountIds").filter((value): value is string => typeof value === "string");
    const defaultAccountId = readText(form, "defaultAccountId");
    const monthly = optionalMoney(form, "monthly");
    const target = optionalMoney(form, "target");
    const months = readMonths(form);
    const updated = await updateSavingsPlan(planId, (plan, movements) => {
      // A fund the plan already uses stays allowed even if it would no longer be
      // offered for a new plan, so an edit never fails over an unrelated fund.
      checkPlanAccounts(context, accountIds.filter((id) => !plan.accountIds.includes(id)), accountIds);
      return editSavingsPlan(
        plan,
        { name: readText(form, "name"), monthly, target, months, accountIds, defaultAccountId },
        movements,
      );
    });
    if (updated === null) throw new InvalidSavingsPlanError("התוכנית אינה קיימת");
    revalidateAll();
    return { ok: true, message: "התוכנית עודכנה" };
  } catch (error) {
    return refusal(error);
  }
}

/** Give a plan whose period ended — or is ending — more months, from this month on. */
export async function extendPlanAction(planId: string, extra: number): Promise<PlanActionResult> {
  await requireHouseholdEmail();
  try {
    const today = dateOf(new Date());
    const updated = await updateSavingsPlan(planId, (plan) => extendSavingsPlan(plan, extra, today));
    if (updated === null) throw new InvalidSavingsPlanError("התוכנית אינה קיימת");
    revalidateAll();
    return { ok: true, message: extra === 1 ? "התוכנית הוארכה בחודש" : `התוכנית הוארכה ב־${extra} חודשים` };
  } catch (error) {
    return refusal(error);
  }
}

/**
 * Delete a plan and its history. Its money stays where it is: the funds keep their
 * balances, and what the plan held there is no longer any plan's.
 */
export async function deletePlanAction(planId: string): Promise<PlanActionResult> {
  await requireHouseholdEmail();
  try {
    const deleted = await deleteSavingsPlan(planId);
    if (!deleted) throw new InvalidSavingsPlanError("התוכנית אינה קיימת");
    revalidateAll();
    return { ok: true, message: "התוכנית נמחקה" };
  } catch (error) {
    return refusal(error);
  }
}

// --- Earmarks: assigning פנוי, and the Withdrawal ------------------------------------

/** Assign some of a fund's פנוי to a plan. Nothing but what the plan counts moves. */
export async function assignFreeAction(accountId: string, form: FormData): Promise<void> {
  await requireHouseholdEmail();
  try {
    const amount = optionalMoney(form, "amount");
    if (amount === null) throw new EarmarkRefusedError("יש להקליד סכום");
    const planId = readText(form, "planId");
    const accounts = await loadMapAccounts();
    const account = accounts.find((candidate) => candidate.id === accountId);
    if (account === undefined) throw new EarmarkRefusedError("הקרן אינה קיימת");
    const today = dateOf(new Date());
    await writePlanMovements(({ plans, movements, projectEarmarks, balances }) => {
      const plan = plans.find((candidate) => candidate.id === planId);
      if (plan === undefined) throw new EarmarkRefusedError("התוכנית אינה קיימת");
      const balance = balanceOn(account, balances.updates, today, balances.positions);
      if (balance === null) throw new EarmarkRefusedError(`ל${account.name} אין יתרה`);
      // A Planned Project's claim is not פנוי either.
      const breakdown = fundBreakdown(balance.amount, earmarksIn(accountId, movements, projectEarmarks));
      const assignment = assignFree({ id: crypto.randomUUID(), plan, accountId, amount, on: today }, breakdown);
      return { movements: [assignment], rows: [], balances: [], archive: null };
    });
  } catch (error) {
    backTo(failureOf(error));
  }
  revalidateAll();
  backTo({ done: "assigned" });
}

/**
 * משיכה: what leaves each fund, prefilled from the plan's Earmarks. The funds go
 * down on מיפוי, what the Earmarks had left returns to פנוי, and the plan moves to
 * the archive.
 */
export async function withdrawPlanAction(planId: string, form: FormData): Promise<PlanActionResult> {
  await requireHouseholdEmail();
  try {
    const accounts = await loadMapAccounts();
    const today = dateOf(new Date());
    const amounts: FundWithdrawal[] = [];
    for (const [key, value] of form.entries()) {
      if (!key.startsWith("withdraw:") || typeof value !== "string") continue;
      const amount = parseMoneyInput(value, SAVINGS_CURRENCY);
      if (amount !== null) amounts.push({ accountId: key.slice("withdraw:".length), amount });
    }
    const typedRate = Number(readText(form, "rate").replace(/,/g, "").trim());
    let withdrawn = "";
    let name = "";
    let into = "";
    await writePlanMovements(({ plans, movements, balances, projects, totalCosts }) => {
      const plan = plans.find((candidate) => candidate.id === planId);
      if (plan === undefined) throw new WithdrawalRefusedError("התוכנית אינה קיימת");
      // A plan linked to a Project pays into it: its Withdrawal is one more Funding Leg.
      const project = plan.projectId === null ? null : (projects.find((candidate) => candidate.id === plan.projectId) ?? null);
      if (plan.projectId !== null && project === null) throw new WithdrawalRefusedError("הפרויקט של התוכנית אינו קיים");
      let rate: ExchangeRate | null = null;
      if (project !== null && project.currency !== SAVINGS_CURRENCY) {
        if (!Number.isFinite(typedRate) || typedRate <= 0) throw new WithdrawalRefusedError("יש להקליד את שער ההמרה");
        rate = exchangeRate("USD", "ILS", typedRate);
      }
      const outcome = withdraw(
        {
          plan,
          accounts,
          on: today,
          amounts,
          newId: () => crypto.randomUUID(),
          into:
            project === null
              ? undefined
              : { project, totalCost: totalCosts.get(project.id) ?? null, rate, legId: crypto.randomUUID() },
        },
        movements,
        balances,
      );
      withdrawn = format(outcome.withdrawn, { withMinorUnits: false });
      name = plan.name;
      into = project === null ? "" : project.name;
      return {
        movements: outcome.movements,
        rows: outcome.rows,
        balances: outcome.balances,
        archive: { planId: plan.id, on: outcome.archivedOn },
        intoProject: project === null || outcome.totalCost === null ? null : { project, leg: outcome.leg, totalCost: outcome.totalCost },
      };
    });
    revalidateAll();
    revalidatePath("/projects", "layout");
    return {
      ok: true,
      message: into === "" ? `נמשכו ${withdrawn} מ${name}. התוכנית עברה לארכיון` : `נמשכו ${withdrawn} מ${name} אל ${into}. התוכנית עברה לארכיון`,
    };
  } catch (error) {
    return refusal(error);
  }
}

// --- Deposits -------------------------------------------------------------------------

/**
 * What one row of החודש asks for, read off the form: the fund row's amount, or the
 * brokerage row's amount per Position and an optional new index fund.
 */
interface TypedRow {
  readonly plan: SavingsPlan;
  readonly accountId: string;
  readonly pending: PendingRow;
  readonly amount: Money | null;
  readonly intoPositions: readonly PositionDeposit[];
}

function readRow(form: FormData, plan: SavingsPlan, state: BalanceState, movements: readonly SavingsMovement[]): TypedRow {
  // The fund picked on the row, when the plan has more than one; otherwise the last one used.
  const picked = readText(form, `account:${plan.id}`);
  const accountId = picked.length > 0 ? picked : depositAccountOf(plan, movements);
  if (!plan.accountIds.includes(accountId)) throw new DepositRefusedError(`הקרן אינה אחת מהקרנות של ${plan.name}`);
  const own = positionsOf(state.positions.positions, accountId);
  if (own.length === 0) {
    const amount = parseMoneyInput(readText(form, `amount:${plan.id}`), SAVINGS_CURRENCY);
    return { plan, accountId, pending: { planId: plan.id, brokerage: false, amount, typed: [] }, amount, intoPositions: [] };
  }
  const intoPositions: PositionDeposit[] = [];
  const typed: (Money | null)[] = [];
  for (const position of own) {
    const amount = parseMoneyInput(readText(form, `position:${plan.id}:${position.id}`), SAVINGS_CURRENCY);
    typed.push(amount);
    if (amount !== null) intoPositions.push({ position, amount });
  }
  const newName = readText(form, `new-name:${plan.id}`).trim();
  const newAmount = parseMoneyInput(readText(form, `new-amount:${plan.id}`), SAVINGS_CURRENCY);
  if (newName.length > 0 || newAmount !== null) {
    if (newName.length === 0 || newAmount === null) {
      throw new DepositRefusedError("לקרן מחקה חדשה יש להקליד גם שם וגם סכום");
    }
    const position = buildMapPosition(crypto.randomUUID(), {
      accountId,
      name: newName,
      securityId: readText(form, `new-security:${plan.id}`),
    });
    typed.push(newAmount);
    intoPositions.push({ position, amount: newAmount, isNew: true });
  }
  return { plan, accountId, pending: { planId: plan.id, brokerage: true, amount: null, typed }, amount: null, intoPositions };
}

/**
 * The deposits form: each row's "אישור" confirms that row, and "אשר הכל" confirms
 * every row with an amount — a brokerage row nobody typed into is skipped. Each
 * Deposit reads the balances the one before it left.
 */
export async function confirmDeposits(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  const which = readText(form, "confirm");
  let count = 0;
  try {
    const [plans, movements, accounts, sourceAccountId] = await Promise.all([
      loadSavingsPlans(),
      loadSavingsMovements(),
      loadMapAccounts(),
      loadSourceAccountId(),
    ]);
    const source = accounts.find((account) => account.id === sourceAccountId);
    if (source === undefined) throw new DepositRefusedError('יש לבחור קודם את העו"ש');
    const today = dateOf(new Date());
    // "אשר הכל" confirms the plans still asking for money; one row's "אישור" any plan not withdrawn.
    const chosen =
      which === "all"
        ? plans.filter((plan) => planStatus(plan, movements, today) === "active")
        : plans.filter((plan) => plan.id === which && !isArchived(plan));
    if (chosen.length === 0) throw new DepositRefusedError("התוכנית אינה קיימת");

    const outcomes = await writeDeposits((initial) => {
      const typed = chosen.map((plan) => readRow(form, plan, initial, movements));
      const ready = new Set(rowsToConfirm(typed.map((row) => row.pending)).map((row) => row.planId));
      if (which !== "all" && ready.size === 0) throw new DepositRefusedError("יש להקליד סכום להפקדה");
      const done: DepositOutcome[] = [];
      let state = initial;
      for (const row of typed) {
        if (!ready.has(row.plan.id)) continue;
        const account = accounts.find((candidate) => candidate.id === row.accountId);
        if (account === undefined) throw new DepositRefusedError(`החשבון של ${row.plan.name} אינו קיים`);
        const outcome = deposit(
          { id: crypto.randomUUID(), plan: row.plan, account, source, on: today, amount: row.amount, intoPositions: row.intoPositions },
          state,
        );
        done.push(outcome);
        state = afterDeposit(state, outcome);
      }
      return done;
    });
    count = outcomes.length;
  } catch (error) {
    backTo(failureOf(error));
  }
  revalidateAll();
  backTo({ done: `deposited:${count}` });
}

/**
 * Undo one of this month's Deposits. The page binds the movement id: the
 * button sits inside the deposits form with its own formAction, and React
 * leaves such a submitter's name and value out of the form data.
 */
export async function undoDepositAction(movementId: string): Promise<void> {
  await requireHouseholdEmail();
  try {
    const today = dateOf(new Date());
    const undone = await undoStoredDeposit(movementId, (recorded, state, movements) =>
      undoDeposit(recorded, state, today, movements),
    );
    if (undone === null) throw new DepositRefusedError("ההפקדה אינה קיימת");
  } catch (error) {
    backTo(failureOf(error));
  }
  revalidateAll();
  backTo({ done: "undone" });
}
