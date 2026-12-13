"use server";

import { revalidatePath } from "next/cache";

import { loadFundingSources, loadPlannedProjects, writeCreatedProject } from "@/db/planned-projects";
import { loadRsuRecords } from "@/db/rsu";
import { loadHouseholdSettings } from "@/db/settings";
import { type ExchangeRate, InvalidMoneyError, type Money, exchangeRate, format, isCurrency, parseMoneyInput } from "@/domain/money/money";
import { CreateProjectRefusedError, type SourceConfirmation, createProject, proposeRsuSale } from "@/domain/projects/create-project";
import { InvalidPlannedProjectError, type FundingSource } from "@/domain/projects/planned-project";
import { InvalidFundingLegError } from "@/domain/projects/projects";
import { InvalidSaleError, LotOversoldError, type SharePrice, parseSharePriceInput } from "@/domain/rsu/rsu-position";
import { WithdrawalRefusedError } from "@/domain/savings/withdrawal";
import { type CalendarDate, compareDates, dateOf, parseDateKey } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import type { PlannedActionResult } from "./actions";

/**
 * צור פרויקט: the confirmation screen's two writes — the proposal an RSU row shows
 * for a price, and the create itself. Each answers rather than redirecting, so a
 * refusal shows on the screen and nothing typed is lost.
 */

function readText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function refusal(error: unknown): PlannedActionResult {
  if (
    error instanceof CreateProjectRefusedError ||
    error instanceof WithdrawalRefusedError ||
    error instanceof InvalidPlannedProjectError
  ) {
    return { ok: false, message: error.message };
  }
  if (error instanceof LotOversoldError) return { ok: false, message: `בהבשלה יש ${error.remaining} מניות; המכירה היא ${error.attempted}` };
  if (error instanceof InvalidSaleError) return { ok: false, message: `המכירה נדחתה: ${error.message}` };
  if (error instanceof InvalidFundingLegError) return { ok: false, message: `רגל המימון נדחתה: ${error.message}` };
  if (error instanceof InvalidMoneyError) return { ok: false, message: "זה אינו סכום. לדוגמה: 12,500" };
  return { ok: false, message: `הפעולה נכשלה: ${error instanceof Error ? error.message : String(error)}` };
}

/** "3.326": shekels to the dollar, the way שער יציג is quoted. */
function readRate(text: string): ExchangeRate | null {
  if (text.length === 0) return null;
  const value = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) throw new CreateProjectRefusedError(`${text} אינו שער`);
  return exchangeRate("USD", "ILS", value);
}

function readPrice(text: string): SharePrice | null {
  if (text.length === 0) return null;
  const price = parseSharePriceInput(text, "USD");
  if (price === null) throw new CreateProjectRefusedError(`${text} אינו מחיר למניה`);
  return price;
}

function readShares(text: string): number | null {
  if (text.length === 0) return null;
  const shares = Number(text.replace(/,/g, ""));
  if (!Number.isSafeInteger(shares) || shares < 0) throw new CreateProjectRefusedError("מספר המניות הוא מספר שלם");
  return shares;
}

function readAmount(text: string, currency: string): Money | null {
  if (!isCurrency(currency)) return null;
  return parseMoneyInput(text, currency);
}

function currencyOf(source: FundingSource): string {
  return source.kind === "savings_plan" ? "ILS" : source.amount.currency;
}

/** The confirmed rows: every source whose box is ticked, with what was typed beside it. */
function readConfirmations(form: FormData, sources: readonly FundingSource[]): SourceConfirmation[] {
  return sources
    .filter((source) => form.get(`confirm:${source.id}`) === "on")
    .map((source) => ({
      sourceId: source.id,
      amount: readAmount(readText(form, `amount:${source.id}`), currencyOf(source)),
      rate: readRate(readText(form, `rate:${source.id}`)),
      price: readPrice(readText(form, `price:${source.id}`)),
      shares: readShares(readText(form, `shares:${source.id}`)),
    }));
}

function readDay(form: FormData, today: CalendarDate): CalendarDate {
  const text = readText(form, "on");
  if (text.length === 0) return today;
  try {
    return parseDateKey(text);
  } catch {
    throw new CreateProjectRefusedError(`${text} אינו תאריך`);
  }
}

export interface ProposalResult {
  readonly ok: boolean;
  /** "133 מניות · נטו $15,006", or why not. */
  readonly message: string;
  readonly shares: number | null;
}

/** What an RSU row would sell at the price typed: the lot selector's proposal. */
export async function proposeRsuAction(plannedProjectId: string, sourceId: string, priceText: string, onText: string): Promise<ProposalResult> {
  await requireHouseholdEmail();
  try {
    const sources = await loadFundingSources();
    const source = sources.find((candidate) => candidate.id === sourceId && candidate.plannedProjectId === plannedProjectId);
    if (source === undefined || source.kind !== "rsu_sale") throw new CreateProjectRefusedError("המקור אינו קיים");
    const price = readPrice(priceText.trim());
    if (price === null) throw new CreateProjectRefusedError("יש להקליד מחיר למניה");
    const today = dateOf(new Date());
    const on = onText.trim().length === 0 ? today : parseDateKey(onText.trim());
    const [records, settings] = await Promise.all([loadRsuRecords(), loadHouseholdSettings()]);
    const proposal = proposeRsuSale({
      rsu: { records, rates: settings.taxRates, fees: settings.fees },
      line: source.line,
      amount: source.amount,
      price,
      on: compareDates(on, today) > 0 ? today : on,
      shares: null,
    });
    const net = format(proposal.sale.netProceeds, { withMinorUnits: false });
    return {
      ok: true,
      message: `${proposal.proposedShares} מניות · נטו ${net}${proposal.reachesTarget ? "" : " · לא מגיע ליעד"}`,
      shares: proposal.proposedShares,
    };
  } catch (error) {
    return { ok: false, message: refusal(error).message, shares: null };
  }
}

/** צור פרויקט: the confirmed sources become the Project's Funding Legs, all at once. */
export async function createProjectAction(plannedProjectId: string, form: FormData): Promise<PlannedActionResult> {
  await requireHouseholdEmail();
  try {
    const today = dateOf(new Date());
    const on = readDay(form, today);
    const [settings, allSources, planned] = await Promise.all([loadHouseholdSettings(), loadFundingSources(), loadPlannedProjects()]);
    const project = planned.find((candidate) => candidate.id === plannedProjectId);
    if (project === undefined) throw new CreateProjectRefusedError("הפרויקט כבר נוצר או נמחק");
    const own = allSources.filter((source) => source.plannedProjectId === plannedProjectId);
    const confirmations = readConfirmations(form, own);
    const totalCostText = readText(form, "totalCost");
    const totalCost = totalCostText.length === 0 ? null : readAmount(totalCostText, project.currency);
    if (totalCostText.length > 0 && totalCost === null) throw new CreateProjectRefusedError("העלות הכוללת אינה סכום");

    const projectId = crypto.randomUUID();
    const created = await writeCreatedProject((state) => {
      const plannedNow = state.projects.find((candidate) => candidate.id === plannedProjectId);
      if (plannedNow === undefined) throw new CreateProjectRefusedError("הפרויקט כבר נוצר או נמחק");
      return createProject({
        planned: plannedNow,
        projectId,
        projectNames: state.projectNames,
        sources: state.sources,
        confirmations,
        plans: state.plans,
        movements: state.movements,
        accounts: state.accounts,
        balances: state.balances,
        projectEarmarks: state.projectEarmarks,
        rsu: state.rsu.grants.length === 0 ? null : { records: state.rsu, rates: settings.taxRates, fees: settings.fees },
        on,
        today,
        totalCost,
        newId: () => crypto.randomUUID(),
      });
    });
    revalidatePath("/projects", "layout");
    revalidatePath("/savings");
    revalidatePath("/where-is-the-money");
    revalidatePath("/rsu");
    const legs = created.legs.length === 1 ? "רגל מימון אחת" : `${created.legs.length} רגלי מימון`;
    return { ok: true, message: `${created.project.name} נוצר · ${legs}`, href: `/projects/${created.project.id}` };
  } catch (error) {
    return refusal(error);
  }
}
