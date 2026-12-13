"use server";

import { revalidatePath } from "next/cache";

import {
  insertPlanSource,
  insertPlannedProject,
  updatePlanSource,
  updatePlannedProject,
  writeFundingSource,
  writeRelease,
} from "@/db/planned-projects";
import { InvalidMoneyError, type Money, isCurrency, parseMoneyInput } from "@/domain/money/money";
import {
  type FundingSource,
  InvalidPlannedProjectError,
  type SourceDefinition,
  buildFundingSource,
  buildPlannedProject,
  deletePlannedProject,
  editPlanSource,
  isRsuLine,
  removeFundingSource,
  savingsPlanSource,
} from "@/domain/projects/planned-project";
import { InvalidSavingsPlanError, SAVINGS_CURRENCY } from "@/domain/savings/savings-plan";
import { dateOf } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import { fundAccounts, fundChoices, loadAccountContext, loadRsuValues } from "./load";

/**
 * Every write on a Planned Project's page. Each answers rather than redirecting, so
 * a refusal shows inside the dialog and nothing typed is lost; each is decided by
 * the domain over what was read inside its own transaction.
 */

export type PlannedActionResult =
  | { readonly ok: true; readonly message: string; readonly href?: string }
  | { readonly ok: false; readonly message: string };

function readText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function revalidateAll(): void {
  revalidatePath("/projects", "layout");
  revalidatePath("/savings");
  revalidatePath("/where-is-the-money");
}

function refusal(error: unknown): PlannedActionResult {
  if (error instanceof InvalidPlannedProjectError || error instanceof InvalidSavingsPlanError) {
    return { ok: false, message: error.message };
  }
  if (error instanceof InvalidMoneyError) return { ok: false, message: "זה אינו סכום. לדוגמה: 12,500" };
  return { ok: false, message: `הפעולה נכשלה: ${error instanceof Error ? error.message : String(error)}` };
}

function requiredMoney(form: FormData, name: string, currency: string): Money {
  if (!isCurrency(currency)) throw new InvalidPlannedProjectError("יש לבחור מטבע");
  const amount = parseMoneyInput(readText(form, name), currency);
  if (amount === null) throw new InvalidPlannedProjectError("יש להקליד סכום");
  return amount;
}

// --- the Planned Project ------------------------------------------------------------

function readProject(id: string, form: FormData) {
  return buildPlannedProject(id, {
    name: readText(form, "name"),
    required: requiredMoney(form, "required", readText(form, "currency")),
  });
}

export async function createPlannedProjectAction(form: FormData): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    const project = readProject(crypto.randomUUID(), form);
    await insertPlannedProject(project, dateOf(new Date()));
    revalidateAll();
    return { ok: true, message: `נוצר פרויקט בתכנון: ${project.name}`, href: `/projects/planned/${project.id}` };
  } catch (error) {
    return refusal(error);
  }
}

export async function updatePlannedProjectAction(id: string, form: FormData): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    const project = readProject(id, form);
    if (!(await updatePlannedProject(project))) throw new InvalidPlannedProjectError("הפרויקט אינו קיים");
    revalidateAll();
    return { ok: true, message: "הפרויקט עודכן" };
  } catch (error) {
    return refusal(error);
  }
}

/** Delete a Planned Project: its fund Earmarks return to פנוי, its plans become ordinary ones. */
export async function deletePlannedProjectAction(id: string): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    let found = false;
    await writeRelease((state) => {
      const project = state.projects.find((candidate) => candidate.id === id);
      if (project === undefined) throw new InvalidPlannedProjectError("הפרויקט אינו קיים");
      found = true;
      return deletePlannedProject(project, state.sources, state.plans);
    }, id);
    if (!found) throw new InvalidPlannedProjectError("הפרויקט אינו קיים");
    revalidateAll();
    return { ok: true, message: "הפרויקט בתכנון נמחק", href: "/projects" };
  } catch (error) {
    return refusal(error);
  }
}

// --- Funding Sources ----------------------------------------------------------------

function readDefinition(form: FormData): SourceDefinition {
  const kind = readText(form, "kind");
  switch (kind) {
    case "fund_withdrawal":
      return {
        kind,
        accountId: readText(form, "accountId"),
        amount: requiredMoney(form, "amount", SAVINGS_CURRENCY),
      };
    case "rsu_sale": {
      const line = readText(form, "line");
      if (!isRsuLine(line)) throw new InvalidPlannedProjectError("יש לבחור שורת RSU");
      return { kind, line, amount: requiredMoney(form, "amount", "USD") };
    }
    case "loan":
      return { kind, lender: readText(form, "lender"), amount: requiredMoney(form, "amount", readText(form, "currency")) };
    case "other":
      return { kind, note: readText(form, "note"), amount: requiredMoney(form, "amount", readText(form, "currency")) };
    default:
      throw new InvalidPlannedProjectError("יש לבחור סוג מקור");
  }
}

function readMonths(form: FormData): number {
  const text = readText(form, "months").trim();
  return text.length === 0 ? Number.NaN : Number(text);
}

/**
 * Add a source, or — with `sourceId` — replace one. A Savings Plan source creates
 * its plan; edited, it changes the plan's monthly amount and months.
 */
export async function saveSourceAction(
  plannedProjectId: string,
  sourceId: string | null,
  form: FormData,
): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    const today = dateOf(new Date());
    const context = await loadAccountContext();
    const funds = fundAccounts(context);

    if (readText(form, "kind") === "savings_plan") {
      const monthly = requiredMoney(form, "monthly", SAVINGS_CURRENCY);
      const months = readMonths(form);
      if (sourceId === null) {
        const accountId = readText(form, "accountId");
        if (!funds.some((account) => account.id === accountId)) throw new InvalidPlannedProjectError("יש לבחור קרן");
        await insertPlanSource((state) => {
          const project = state.projects.find((candidate) => candidate.id === plannedProjectId);
          if (project === undefined) throw new InvalidPlannedProjectError("הפרויקט אינו קיים");
          return savingsPlanSource({
            sourceId: crypto.randomUUID(),
            planId: crypto.randomUUID(),
            project,
            terms: { monthly, months, accountId },
            today,
          });
        }, today);
        revalidateAll();
        return { ok: true, message: "נוצרה תוכנית חיסכון לפרויקט. היא מופיעה בחסכונות" };
      }
      await updatePlanSource((state) => {
        const source = state.sources.find((candidate) => candidate.id === sourceId);
        if (source === undefined || source.kind !== "savings_plan") throw new InvalidPlannedProjectError("המקור אינו קיים");
        const plan = state.plans.find((candidate) => candidate.id === source.planId);
        if (plan === undefined) throw new InvalidPlannedProjectError("התוכנית אינה קיימת");
        return editPlanSource(plan, { monthly, months }, state.movements);
      });
      revalidateAll();
      return { ok: true, message: "התוכנית עודכנה" };
    }

    const definition = readDefinition(form);
    const rsu = definition.kind === "rsu_sale" ? await loadRsuValues(today) : null;
    await writeFundingSource((state) => {
      if (!state.projects.some((candidate) => candidate.id === plannedProjectId)) {
        throw new InvalidPlannedProjectError("הפרויקט אינו קיים");
      }
      let replacing: FundingSource | null = null;
      if (sourceId !== null) {
        replacing = state.sources.find((candidate) => candidate.id === sourceId) ?? null;
        if (replacing === null || replacing.plannedProjectId !== plannedProjectId) {
          throw new InvalidPlannedProjectError("המקור אינו קיים");
        }
        if (replacing.kind === "savings_plan") throw new InvalidPlannedProjectError("תוכנית חיסכון אינה הופכת למקור מסוג אחר");
      }
      const choices = fundChoices({
        accounts: funds,
        positions: context.positions,
        balances: state.balances,
        movements: state.movements,
        sources: state.sources,
        today,
      });
      return buildFundingSource(sourceId ?? crypto.randomUUID(), plannedProjectId, definition, { funds: choices, rsu }, replacing);
    });
    revalidateAll();
    return { ok: true, message: sourceId === null ? "נוסף מקור מימון" : "המקור עודכן" };
  } catch (error) {
    return refusal(error);
  }
}

/** Remove one source: a fund's Earmark returns to פנוי, a plan becomes an ordinary one and keeps its money. */
export async function removeSourceAction(sourceId: string): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    await writeRelease((state) => {
      const source = state.sources.find((candidate) => candidate.id === sourceId);
      if (source === undefined) throw new InvalidPlannedProjectError("המקור אינו קיים");
      return removeFundingSource(source, state.plans);
    });
    revalidateAll();
    return { ok: true, message: "המקור הוסר" };
  } catch (error) {
    return refusal(error);
  }
}
