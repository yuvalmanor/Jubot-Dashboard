/**
 * Line Sources — the lines on מיפוי that nobody types.
 *
 * Framework-free per ADR 0004.
 *
 * Two kinds of line arrive ready-made, and Map View reads them like any other:
 *
 * - **A Project's line** is its latest Valuation on or before the date, with the
 *   source beside it (ADR 0005), or its Total Cost when nothing has been stated.
 *   Never the Pot, never the Funding Legs: what the Legs brought beyond the Total
 *   Cost sits in the Company's Mercury account and is counted there, once.
 * - **RSU is two lines**, the Qualified and the Unqualified shares held, at the
 *   latest recorded share price. The RSU page owns the position and the 24-month
 *   rule; this only prices what it reports, for today.
 *
 * And because these lines carry what some Accounts used to carry — the property
 * account a Project names, the account the RSU position was derived into — those
 * Accounts step aside on מיפוי, so nothing is counted twice.
 */

import { type Money } from "@/domain/money/money";
import {
  type Project,
  type ProjectValuation,
  type ValuationBasis,
  latestValuation,
} from "@/domain/projects/projects";
import { type RsuPosition, type SharePrice, valueOf } from "@/domain/rsu/rsu-position";
import { type CalendarDate, compareDates } from "@/domain/time/calendar-date";

import { type MapAccount } from "./account";
import { type MapLine } from "./map-view";

// --- Projects ---------------------------------------------------------------------

export const VALUATION_BASIS_LABELS: Record<ValuationBasis, string> = {
  market: "שווי שוק",
  estimate: "הערכה",
};

/** What a Project's figure is, and on whose word. */
export type ProjectFigure =
  | { readonly kind: "valuation"; readonly valuation: ProjectValuation }
  | { readonly kind: "total-cost" }
  | { readonly kind: "none" };

export interface ProjectLineReading {
  readonly project: Project;
  /** Null when neither a Valuation nor a Total Cost has been stated — not zero. */
  readonly line: MapLine | null;
  readonly figure: ProjectFigure;
  /** What was typed as the Project's Total Cost, shown beside a Valuation always. */
  readonly totalCost: Money | null;
}

export class InvalidTotalCostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTotalCostError";
  }
}

/** A typed Total Cost: in the Project's own currency, and never negative. */
export function requireTotalCost(project: Project, amount: Money): Money {
  if (amount.currency !== project.currency) {
    throw new InvalidTotalCostError(
      `${project.name} is run in ${project.currency}; a Total Cost in ${amount.currency} cannot be recorded on it`,
    );
  }
  if (amount.minorUnits < 0) throw new InvalidTotalCostError("A Total Cost cannot be negative");
  return amount;
}

/** The line id a Project reads under, distinct from any Account's. */
export function projectLineId(projectId: string): string {
  return `project:${projectId}`;
}

/**
 * A Project's line on a date. Every Project is under השקעות and is נדל"ן, in its own
 * currency. A Project not yet started on the date has no line.
 */
export function projectLine(input: {
  readonly project: Project;
  readonly totalCost: Money | null;
  readonly valuations: readonly ProjectValuation[];
  readonly on: CalendarDate;
}): ProjectLineReading | null {
  const { project, totalCost, on } = input;
  if (compareDates(project.startedOn, on) > 0) return null;

  const line = (amount: Money): MapLine => ({
    id: projectLineId(project.id),
    name: project.name,
    bucket: "investments",
    assetClass: "real_estate",
    amount,
  });

  const valuation = latestValuation(input.valuations, project.id, on);
  if (valuation !== null) {
    return { project, line: line(valuation.amount), figure: { kind: "valuation", valuation }, totalCost };
  }
  if (totalCost !== null) {
    return { project, line: line(totalCost), figure: { kind: "total-cost" }, totalCost };
  }
  return { project, line: null, figure: { kind: "none" }, totalCost };
}

/** How a Valuation's source reads beside the figure: `הערכה · דוח הספונסר`. */
export function valuationSourceLabel(valuation: ProjectValuation): string {
  return `${VALUATION_BASIS_LABELS[valuation.basis]} · ${valuation.source}`;
}

// --- RSU --------------------------------------------------------------------------

export const RSU_QUALIFIED_LINE_ID = "rsu:qualified";
export const RSU_UNQUALIFIED_LINE_ID = "rsu:unqualified";

export const RSU_LINE_LABELS = {
  qualified: "RSU — עברו שנתיים",
  unqualified: "RSU — טרם עברו שנתיים",
} as const;

export interface RsuLines {
  readonly qualified: MapLine;
  readonly unqualified: MapLine;
  readonly qualifiedShares: number;
  readonly unqualifiedShares: number;
  readonly price: SharePrice;
}

/**
 * The two RSU lines: the Qualified and the Unqualified shares the position holds,
 * each at the one price given. Both are השקעות and שוק ההון, in the price's
 * currency. The position is read for today by the caller; past dates belong to the
 * RSU work, not here.
 */
export function rsuLines(position: RsuPosition, price: SharePrice): RsuLines {
  const line = (id: string, name: string, amount: Money): MapLine => ({
    id,
    name,
    bucket: "investments",
    assetClass: "capital_market",
    amount,
  });
  return {
    qualified: line(RSU_QUALIFIED_LINE_ID, RSU_LINE_LABELS.qualified, valueOf(price, position.qualifiedShares)),
    unqualified: line(
      RSU_UNQUALIFIED_LINE_ID,
      RSU_LINE_LABELS.unqualified,
      valueOf(price, position.unqualifiedShares),
    ),
    qualifiedShares: position.qualifiedShares,
    unqualifiedShares: position.unqualifiedShares,
    price,
  };
}

// --- the Accounts these lines replace ---------------------------------------------

/**
 * The Accounts whose value now arrives as a Project or RSU line: the account a
 * Project names, and the account the RSU position was carried in. They are not
 * listed as typed lines on מיפוי, or the same money would be counted twice. They
 * are not closed either — the old screens still read them until they retire.
 */
export function accountsCarriedByLines(input: {
  readonly projects: readonly Project[];
  readonly rsuAccountId: string | null;
}): ReadonlySet<string> {
  const carried = new Set<string>();
  for (const project of input.projects) {
    if (project.accountId !== null) carried.add(project.accountId);
  }
  if (input.rsuAccountId !== null) carried.add(input.rsuAccountId);
  return carried;
}

/** The Accounts that are typed lines on מיפוי: every Account not carried by another line. */
export function typedAccounts(
  accounts: readonly MapAccount[],
  carried: ReadonlySet<string>,
): readonly MapAccount[] {
  return accounts.filter((account) => !carried.has(account.id));
}
