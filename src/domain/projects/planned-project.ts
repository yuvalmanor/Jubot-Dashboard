/**
 * Planned Project (פרויקט בתכנון) — a Project before צור פרויקט, and the Funding
 * Sources (מקורות מימון) it will be paid with.
 *
 * Framework-free per ADR 0004.
 *
 * A Planned Project is a name, the currency it will be run in, and what it needs.
 * Each Funding Source is the future-tense Funding Leg: a kind, an amount in its own
 * currency, and what the kind names — no rate, because nothing has been converted
 * yet. Five kinds:
 *
 * - **Savings Plan.** A real plan, linked to the Planned Project: it appears in
 *   החודש like any other, and its money leaves only through the Project. What it
 *   brings is the plan's own target, never a copy that could drift from it.
 * - **Fund withdrawal.** A fund and an amount: the Project's Earmark in the fund,
 *   so the money it will draw no longer reads as פנוי.
 * - **RSU.** One of the two RSU lines on מיפוי and a gross amount up to its value;
 *   it brings that amount less the line's tax rate, applied once.
 * - **Loan** and **other.**
 *
 * The page reads three figures — needed, covered, missing — at a rate that is
 * handed in and named (today's שער יציג). A source in another currency than the
 * Project's is never converted at a rate nobody named; without one it is counted
 * nowhere and the reading says so.
 *
 * A Planned Project is read only here and on its own page: nothing on מיפוי, שווי
 * נטו or the Annual Review knows it exists.
 */

import {
  type Currency,
  type ExchangeRate,
  type Money,
  add,
  compare,
  convert,
  convertBack,
  format,
  isNegative,
  isZero,
  multiply,
  negate,
  subtract,
  zero,
} from "@/domain/money/money";
import type { TaxRates } from "@/domain/rsu/rsu-tax";
import type { FundBreakdown, ProjectEarmark } from "@/domain/savings/earmarks";
import {
  type SavingsMovement,
  type SavingsPlan,
  createSavingsPlan,
  editSavingsPlan,
  savedSoFar,
} from "@/domain/savings/savings-plan";
import { type CalendarDate, monthContaining } from "@/domain/time/calendar-date";

export class InvalidPlannedProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPlannedProjectError";
  }
}

// --- the Planned Project ----------------------------------------------------------

export interface PlannedProject {
  readonly id: string;
  readonly name: string;
  /** The currency the Project will be run in, and the one its figures read in. */
  readonly currency: Currency;
  /** What it needs, in its own currency. */
  readonly required: Money;
}

export interface PlannedProjectDefinition {
  readonly name: string;
  readonly required: Money;
}

export const PLANNED_PROJECT_NAME_MAX = 60;

function cleanName(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/** A Planned Project's currency is its required amount's. */
export function buildPlannedProject(id: string, definition: PlannedProjectDefinition): PlannedProject {
  const name = cleanName(definition.name);
  if (name.length === 0) throw new InvalidPlannedProjectError("לפרויקט יש שם");
  if (name.length > PLANNED_PROJECT_NAME_MAX) {
    throw new InvalidPlannedProjectError(`שם פרויקט הוא עד ${PLANNED_PROJECT_NAME_MAX} תווים`);
  }
  if (isNegative(definition.required) || isZero(definition.required)) {
    throw new InvalidPlannedProjectError("הסכום הדרוש גדול מאפס");
  }
  return { id, name, currency: definition.required.currency, required: definition.required };
}

// --- Funding Sources --------------------------------------------------------------

export type FundingSourceKind = "savings_plan" | "fund_withdrawal" | "rsu_sale" | "loan" | "other";

export const FUNDING_SOURCE_KINDS: readonly FundingSourceKind[] = [
  "savings_plan",
  "fund_withdrawal",
  "rsu_sale",
  "loan",
  "other",
];

export const FUNDING_SOURCE_LABELS: Record<FundingSourceKind, string> = {
  savings_plan: "תוכנית חיסכון",
  fund_withdrawal: "משיכה מקרן",
  rsu_sale: "מכירת RSU",
  loan: "הלוואה",
  other: "אחר",
};

export function isFundingSourceKind(value: unknown): value is FundingSourceKind {
  return typeof value === "string" && (FUNDING_SOURCE_KINDS as readonly string[]).includes(value);
}

/** One of the two RSU lines on מיפוי. */
export type RsuLine = "qualified" | "unqualified";

export const RSU_LINES: readonly RsuLine[] = ["qualified", "unqualified"];

export const RSU_LINE_NAMES: Record<RsuLine, string> = {
  qualified: "עברו שנתיים",
  unqualified: "טרם עברו שנתיים",
};

export function isRsuLine(value: unknown): value is RsuLine {
  return value === "qualified" || value === "unqualified";
}

interface SourceCommon {
  readonly id: string;
  readonly plannedProjectId: string;
}

export type FundingSource =
  | (SourceCommon & { readonly kind: "savings_plan"; readonly planId: string })
  | (SourceCommon & { readonly kind: "fund_withdrawal"; readonly accountId: string; readonly amount: Money })
  | (SourceCommon & { readonly kind: "rsu_sale"; readonly line: RsuLine; readonly amount: Money })
  | (SourceCommon & { readonly kind: "loan"; readonly lender: string; readonly amount: Money })
  | (SourceCommon & { readonly kind: "other"; readonly note: string | null; readonly amount: Money });

/** What is typed for a source of any kind but a Savings Plan. */
export type SourceDefinition =
  | { readonly kind: "fund_withdrawal"; readonly accountId: string; readonly amount: Money }
  | { readonly kind: "rsu_sale"; readonly line: RsuLine; readonly amount: Money }
  | { readonly kind: "loan"; readonly lender: string; readonly amount: Money }
  | { readonly kind: "other"; readonly note: string | null; readonly amount: Money };

/** A fund a source may draw from, with its bar as it stands. */
export interface FundChoice {
  readonly accountId: string;
  readonly name: string;
  readonly breakdown: FundBreakdown;
}

/** What a source is checked against when it is written. */
export interface SourceContext {
  /** The funds a source may draw from. */
  readonly funds: readonly FundChoice[];
  /** Each RSU line's value today, or null when the RSU page has no price yet. */
  readonly rsu: { readonly qualified: Money; readonly unqualified: Money } | null;
}

function positive(amount: Money, what: string): void {
  if (isNegative(amount) || isZero(amount)) throw new InvalidPlannedProjectError(`${what} גדול מאפס`);
}

function whole(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

/**
 * A source of any kind but a Savings Plan, checked for writing. `replacing` is the
 * source an edit replaces: its own Earmark is not counted against the fund.
 *
 * - A fund withdrawal is in the fund's currency, and claims no more than the fund's
 *   פנוי — an Earmark is assigned out of what no one else claims.
 * - An RSU source is in the line's currency, and no more than the line is worth.
 */
export function buildFundingSource(
  id: string,
  plannedProjectId: string,
  definition: SourceDefinition,
  context: SourceContext,
  replacing: FundingSource | null = null,
): FundingSource {
  const common = { id, plannedProjectId };
  switch (definition.kind) {
    case "fund_withdrawal": {
      const fund = context.funds.find((candidate) => candidate.accountId === definition.accountId);
      if (fund === undefined) throw new InvalidPlannedProjectError("יש לבחור קרן");
      if (definition.amount.currency !== fund.breakdown.balance.currency) {
        throw new InvalidPlannedProjectError(`הסכום הוא במטבע של ${fund.name}`);
      }
      positive(definition.amount, "הסכום");
      const own =
        replacing !== null && replacing.kind === "fund_withdrawal" && replacing.accountId === fund.accountId
          ? replacing.amount
          : zero(fund.breakdown.free.currency);
      const free = add(fund.breakdown.free, own);
      if (compare(definition.amount, free) > 0) {
        throw new InvalidPlannedProjectError(`ב${fund.name} פנויים ${whole(free)}; אי אפשר לייעד יותר מהפנוי בקרן`);
      }
      return { ...common, kind: "fund_withdrawal", accountId: fund.accountId, amount: definition.amount };
    }
    case "rsu_sale": {
      if (context.rsu === null) throw new InvalidPlannedProjectError("אין עדיין מחיר מניה בעמוד ה־RSU");
      const value = context.rsu[definition.line];
      if (definition.amount.currency !== value.currency) {
        throw new InvalidPlannedProjectError(`שורת ה־RSU היא ב־${value.currency}`);
      }
      positive(definition.amount, "הסכום");
      if (compare(definition.amount, value) > 0) {
        throw new InvalidPlannedProjectError(`השורה "${RSU_LINE_NAMES[definition.line]}" שווה ${whole(value)}`);
      }
      return { ...common, kind: "rsu_sale", line: definition.line, amount: definition.amount };
    }
    case "loan": {
      const lender = cleanName(definition.lender);
      if (lender.length === 0) throw new InvalidPlannedProjectError("להלוואה יש מלווה");
      positive(definition.amount, "הסכום");
      return { ...common, kind: "loan", lender, amount: definition.amount };
    }
    case "other": {
      const note = definition.note === null ? "" : cleanName(definition.note);
      positive(definition.amount, "הסכום");
      return { ...common, kind: "other", note: note.length === 0 ? null : note, amount: definition.amount };
    }
  }
}

// --- the Savings Plan source ------------------------------------------------------

/** "10,000 × 5 חודשים" into one fund. */
export interface PlanSourceTerms {
  readonly monthly: Money;
  readonly months: number;
  readonly accountId: string;
}

/**
 * A Savings Plan source creates a real plan, linked to the Planned Project: named
 * after it, starting this month, with the monthly amount × the months as its
 * target. It appears in החודש like any other plan.
 */
export function savingsPlanSource(input: {
  readonly sourceId: string;
  readonly planId: string;
  readonly project: PlannedProject;
  readonly terms: PlanSourceTerms;
  readonly today: CalendarDate;
}): { readonly plan: SavingsPlan; readonly source: FundingSource } {
  const { project, terms } = input;
  if (!Number.isInteger(terms.months) || terms.months < 1) {
    throw new InvalidPlannedProjectError("מספר החודשים הוא מספר שלם מאחד ומעלה");
  }
  const { plan } = createSavingsPlan(
    input.planId,
    {
      name: project.name,
      monthly: terms.monthly,
      target: multiply(terms.monthly, terms.months),
      months: terms.months,
      startMonth: monthContaining(input.today),
      accountId: terms.accountId,
      plannedProjectId: project.id,
    },
    input.today,
  );
  return { plan, source: { id: input.sourceId, plannedProjectId: project.id, kind: "savings_plan", planId: plan.id } };
}

/**
 * A Savings Plan source edited from the Project's page: its monthly amount and
 * months, and so its target. Everything else about the plan — its funds, its name —
 * stays as it is, and its movements are never touched.
 */
export function editPlanSource(
  plan: SavingsPlan,
  terms: Omit<PlanSourceTerms, "accountId">,
  movements: readonly SavingsMovement[],
): SavingsPlan {
  if (!Number.isInteger(terms.months) || terms.months < 1) {
    throw new InvalidPlannedProjectError("מספר החודשים הוא מספר שלם מאחד ומעלה");
  }
  return editSavingsPlan(
    plan,
    {
      name: plan.name,
      monthly: terms.monthly,
      target: multiply(terms.monthly, terms.months),
      months: terms.months,
      accountIds: plan.accountIds,
      defaultAccountId: plan.defaultAccountId,
    },
    movements,
  );
}

/**
 * What a Savings Plan brings: its target; without one, its monthly amount over its
 * months; without those either, what it has saved so far.
 */
export function plannedAmountOf(plan: SavingsPlan, movements: readonly SavingsMovement[]): Money {
  if (plan.target !== null) return plan.target;
  if (plan.monthly !== null && plan.months !== null) return multiply(plan.monthly, plan.months);
  return savedSoFar(plan, movements);
}

// --- Earmarks ---------------------------------------------------------------------

/**
 * How a Planned Project's Earmark is named on a fund's bar: "CGM 3 · בתכנון", so it
 * never reads as the Savings Plan of the same name saving for it.
 */
export function plannedEarmarkName(projectName: string): string {
  return `${projectName} · בתכנון`;
}

/** Every Planned Project's claim on a fund: one per fund-withdrawal source. */
export function projectEarmarksOf(sources: readonly FundingSource[]): readonly ProjectEarmark[] {
  return sources.flatMap((source) =>
    source.kind === "fund_withdrawal"
      ? [{ plannedProjectId: source.plannedProjectId, accountId: source.accountId, amount: source.amount }]
      : [],
  );
}

// --- reading the page -------------------------------------------------------------

/** The rate covered and missing are read at, with its name and date: "שער יציג" of a day. */
export interface PlanningRate {
  readonly rate: ExchangeRate;
  readonly name: string;
  readonly on: CalendarDate;
}

export interface SourceReading {
  readonly source: FundingSource;
  /** What the source is, in its own currency: gross, for an RSU sale. */
  readonly amount: Money;
  /** The RSU line's tax on it, or null for any other kind. */
  readonly tax: Money | null;
  /** The rate the tax was read at, in basis points, or null. */
  readonly taxBasisPoints: number | null;
  /** What it brings, in its own currency: the amount less the tax. */
  readonly net: Money;
  /** What it brings in the Project's currency; null when no rate converts it. */
  readonly inProject: Money | null;
  /** Whether it was read in the Project's currency at the rate: "לפי שער היום". */
  readonly converted: boolean;
  /** A Savings Plan source: the plan, and what it has saved so far. */
  readonly plan: SavingsPlan | null;
  readonly saved: Money | null;
}

export interface PlannedProjectReading {
  readonly project: PlannedProject;
  readonly needed: Money;
  /** What the sources bring, in the Project's currency, at the rate. */
  readonly covered: Money;
  /** What is still missing: nought once covered. */
  readonly missing: Money;
  /** What the sources bring beyond what is needed: nought until then. */
  readonly beyond: Money;
  readonly sources: readonly SourceReading[];
  /** The rate everything not in the Project's currency was read at, when one was given. */
  readonly rate: PlanningRate | null;
  /** Sources no rate could convert: counted nowhere. */
  readonly unconverted: readonly string[];
}

function inCurrency(amount: Money, currency: Currency, rate: PlanningRate | null): Money | null {
  if (amount.currency === currency) return amount;
  if (rate === null) return null;
  if (rate.rate.from === amount.currency && rate.rate.to === currency) return convert(amount, rate.rate);
  if (rate.rate.to === amount.currency && rate.rate.from === currency) return convertBack(amount, rate.rate);
  return null;
}

/** The RSU line's rate: the capital-gains rate for Qualified Shares, the ordinary rate otherwise. */
export function lineTaxBasisPoints(line: RsuLine, rates: TaxRates): number {
  return line === "qualified" ? rates.capitalGainsBasisPoints : rates.ordinaryBasisPoints;
}

/** An RSU source's tax: its gross amount at its line's rate, once. */
export function rsuTax(amount: Money, line: RsuLine, rates: TaxRates): Money {
  return multiply(amount, `${lineTaxBasisPoints(line, rates)}e-4`);
}

export function readPlannedProject(input: {
  readonly project: PlannedProject;
  readonly sources: readonly FundingSource[];
  readonly plans: readonly SavingsPlan[];
  readonly movements: readonly SavingsMovement[];
  readonly taxRates: TaxRates;
  readonly rate: PlanningRate | null;
}): PlannedProjectReading {
  const { project, rate } = input;
  const currency = project.currency;
  const readings: SourceReading[] = [];
  for (const source of input.sources) {
    if (source.plannedProjectId !== project.id) continue;
    let amount: Money;
    let tax: Money | null = null;
    let taxBasisPoints: number | null = null;
    let plan: SavingsPlan | null = null;
    let saved: Money | null = null;
    if (source.kind === "savings_plan") {
      plan = input.plans.find((candidate) => candidate.id === source.planId) ?? null;
      if (plan === null) continue;
      amount = plannedAmountOf(plan, input.movements);
      saved = savedSoFar(plan, input.movements);
    } else {
      amount = source.amount;
      if (source.kind === "rsu_sale") {
        taxBasisPoints = lineTaxBasisPoints(source.line, input.taxRates);
        tax = rsuTax(amount, source.line, input.taxRates);
      }
    }
    const net = tax === null ? amount : subtract(amount, tax);
    readings.push({
      source,
      amount,
      tax,
      taxBasisPoints,
      net,
      inProject: inCurrency(net, currency, rate),
      converted: net.currency !== currency,
      plan,
      saved,
    });
  }

  const covered = readings.reduce(
    (total, reading) => (reading.inProject === null ? total : add(total, reading.inProject)),
    zero(currency),
  );
  const left = subtract(project.required, covered);
  return {
    project,
    needed: project.required,
    covered,
    missing: isNegative(left) ? zero(currency) : left,
    beyond: isNegative(left) ? subtract(covered, project.required) : zero(currency),
    sources: readings,
    rate: readings.some((reading) => reading.converted) ? rate : null,
    unconverted: readings.filter((reading) => reading.inProject === null).map((reading) => reading.source.id),
  };
}

/** The three figures again in another currency: the shekels beside a dollar Project. */
export interface FiguresIn {
  readonly needed: Money;
  readonly covered: Money;
  readonly missing: Money;
  readonly beyond: Money;
}

/**
 * A Project's figures read in another currency at the rate: needed and covered are
 * converted, and missing or beyond follow from them, so the three still add up.
 * Null when the Project is already in that currency or no rate converts it.
 */
export function figuresIn(reading: PlannedProjectReading, currency: Currency, rate: PlanningRate | null): FiguresIn | null {
  if (reading.project.currency === currency) return null;
  const needed = inCurrency(reading.needed, currency, rate);
  const covered = inCurrency(reading.covered, currency, rate);
  if (needed === null || covered === null) return null;
  const left = subtract(needed, covered);
  return {
    needed,
    covered,
    missing: isNegative(left) ? zero(currency) : left,
    beyond: isNegative(left) ? negate(left) : zero(currency),
  };
}

// --- removing ---------------------------------------------------------------------

/** What removing a source, or a whole Planned Project, changes. */
export interface Release {
  /** The sources that go. */
  readonly sourceIds: readonly string[];
  /** The fund Earmarks that go with them, back to פנוי. */
  readonly releasedEarmarks: readonly ProjectEarmark[];
  /** The linked plans, now ordinary ones that keep their money. */
  readonly unlinkedPlans: readonly SavingsPlan[];
}

function releaseOf(sources: readonly FundingSource[], plans: readonly SavingsPlan[]): Release {
  const planIds = new Set(sources.flatMap((source) => (source.kind === "savings_plan" ? [source.planId] : [])));
  return {
    sourceIds: sources.map((source) => source.id),
    releasedEarmarks: projectEarmarksOf(sources),
    unlinkedPlans: plans
      .filter((plan) => planIds.has(plan.id))
      .map((plan) => ({ ...plan, plannedProjectId: null })),
  };
}

/** Removing one source: a fund's Earmark returns to פנוי, a plan becomes an ordinary one. */
export function removeFundingSource(source: FundingSource, plans: readonly SavingsPlan[]): Release {
  return releaseOf([source], plans);
}

/**
 * Deleting a Planned Project: every source goes, its fund Earmarks return to פנוי,
 * and its Savings Plans — linked by a source or by the plan itself — become
 * ordinary plans that keep their money.
 */
export function deletePlannedProject(
  project: PlannedProject,
  sources: readonly FundingSource[],
  plans: readonly SavingsPlan[],
): Release {
  const own = sources.filter((source) => source.plannedProjectId === project.id);
  const release = releaseOf(own, plans);
  const linked = plans
    .filter((plan) => plan.plannedProjectId === project.id && !release.unlinkedPlans.some((done) => done.id === plan.id))
    .map((plan) => ({ ...plan, plannedProjectId: null }));
  return { ...release, unlinkedPlans: [...release.unlinkedPlans, ...linked] };
}
