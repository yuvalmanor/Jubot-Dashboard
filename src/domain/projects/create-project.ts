/**
 * Create Project (צור פרויקט) — a Planned Project becomes a Project.
 *
 * Framework-free per ADR 0004.
 *
 * One function takes the Planned Project, the sources the household confirmed —
 * each with its actual amount and, where currencies differ, the rate it was
 * converted at — the day, and everything those sources touch. It returns, as one
 * value, every change: the Project, its Funding Legs and Total Cost, the funds'
 * new rows on מיפוי, a linked plan's Withdrawal, the RSU sales lot by lot, and
 * what becomes of the sources that were not confirmed. The caller writes it in one
 * transaction.
 *
 * What confirming does, per kind:
 *
 * - **A fund withdrawal** lowers the fund by what was confirmed, with a negative
 *   Contribution, and its Earmark goes: the money it promised has left. It becomes
 *   a "converted shekels" leg at the confirmed rate.
 * - **A Savings Plan** is withdrawn through the Project: its funds go down, what
 *   its Earmarks had left returns to פנוי, the plan moves to the archive, and the
 *   money becomes a "converted shekels" leg. Only a plan that is no longer saving
 *   is ready; a running one stays linked to the Project, and its Withdrawal later
 *   becomes one more leg.
 * - **An RSU sale** proposes shares with the existing lot selector, run on the
 *   position narrowed to the chosen line's lots, aiming at what the source was
 *   planned to bring — its amount less the line's tax. The household may change the
 *   count. Each lot's part is one sale, through the same check the RSU page's sale
 *   uses, and what the sale nets is a "dollars from the start" leg.
 * - **A loan, or another source,** becomes a leg as it is. No Account goes down:
 *   loans are not tracked as debts.
 *
 * The Project's Total Cost starts as the sum of the confirmed legs in its currency,
 * and may be typed instead. On מיפוי the household total therefore moves only by
 * the rate difference and the RSU tax, and up by a loan.
 *
 * What is not confirmed: a Savings Plan stays linked, now to the Project; a fund
 * withdrawal's Earmark returns to פנוי; anything else stays on the Planned Project
 * as the record of the plan, which nothing reads further.
 */

import {
  type Currency,
  type ExchangeRate,
  type Money,
  add,
  compare,
  format,
  isNegative,
  isZero,
  negate,
  subtract,
  zero,
} from "@/domain/money/money";
import { type LotSelection, selectLots } from "@/domain/rsu/lot-selector";
import {
  type Grant,
  type Lot,
  type RsuPosition,
  type Sale,
  type SharePrice,
  type Vest,
  buildSale,
  readPosition,
  requireWithinLot,
} from "@/domain/rsu/rsu-position";
import { type FeeSchedule, type LotAllocation, type SaleProceeds, type TaxRates, sellShares } from "@/domain/rsu/rsu-tax";
import { type BalanceState, type MovementRow, accountRows, addToDay } from "@/domain/savings/deposit";
import { type ProjectEarmark, earmarksIn, fundBreakdown } from "@/domain/savings/earmarks";
import { type SavingsMovement, type SavingsPlan, planStatus, savedSoFar } from "@/domain/savings/savings-plan";
import { type FundWithdrawal, planLegSource, withdraw, withdrawalPrefill } from "@/domain/savings/withdrawal";
import { type CalendarDate, compareDates, dateKey, datesEqual, formatDate } from "@/domain/time/calendar-date";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { type BalanceUpdate, balanceOn } from "@/domain/where-is-the-money/balance-history";

import { type FundingSource, type PlannedProject, RSU_LINE_NAMES, type RsuLine, rsuTax } from "./planned-project";
import { type FundingLeg, type Project, buildFundingLeg, buildProject, legInPotCurrency } from "./projects";

export class CreateProjectRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreateProjectRefusedError";
  }
}

function whole(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

// --- the RSU sale -----------------------------------------------------------------

/** The RSU page's records, and what a sale is priced with. */
export interface RsuContext {
  readonly records: {
    readonly grants: readonly Grant[];
    readonly vests: readonly Vest[];
    readonly sales: readonly Sale[];
  };
  readonly rates: TaxRates;
  readonly fees: FeeSchedule;
}

/**
 * The position narrowed to one מיפוי line's lots: the Qualified ones for "עברו
 * שנתיים", the others for "טרם עברו שנתיים", as of the day the position was read.
 * Nothing that has not vested is in it, so the lot selector can only choose among
 * shares the line actually holds.
 */
export function narrowToLine(position: RsuPosition, line: RsuLine): RsuPosition {
  const lots = position.lots.filter((lot) => lot.remainingShares > 0 && lot.qualified === (line === "qualified"));
  return { ...position, lots, future: [], futureShares: 0 };
}

/** What an RSU source would sell: the proposed shares, or the count typed instead. */
export interface RsuProposal {
  readonly line: RsuLine;
  /** What the sale aims to net: the source's amount less its line's tax. */
  readonly target: Money;
  /** What the lot selector proposed. */
  readonly proposedShares: number;
  /** Every share the line holds on the day. */
  readonly availableShares: number;
  readonly allocations: readonly LotAllocation[];
  readonly sale: SaleProceeds;
  /** Whether the proposal nets the target: false when the line is too small at this price. */
  readonly reachesTarget: boolean;
}

/**
 * Shares out of the line's lots for a count other than the proposal's: the
 * proposal's own shares first, then the line's other shares, oldest first. A
 * smaller count keeps the proposal's lots in order and stops when it is reached.
 */
function allocationFor(proposal: readonly LotAllocation[], lots: readonly Lot[], shares: number): readonly LotAllocation[] {
  const taken = new Map<string, number>();
  let remaining = shares;
  for (const allocation of proposal) {
    const take = Math.min(allocation.shares, remaining);
    if (take > 0) taken.set(allocation.lot.vest.id, take);
    remaining -= take;
  }
  const order = [...proposal.map((allocation) => allocation.lot), ...lots.filter((lot) => !proposal.some((a) => a.lot.vest.id === lot.vest.id))];
  for (const lot of order) {
    if (remaining === 0) break;
    const room = lot.remainingShares - (taken.get(lot.vest.id) ?? 0);
    const take = Math.min(room, remaining);
    if (take <= 0) continue;
    taken.set(lot.vest.id, (taken.get(lot.vest.id) ?? 0) + take);
    remaining -= take;
  }
  return lots.flatMap((lot) => {
    const count = taken.get(lot.vest.id) ?? 0;
    return count > 0 ? [{ lot, shares: count }] : [];
  });
}

/**
 * The shares an RSU source sells at a price on a day. The lot selector is reused
 * unchanged, on the position narrowed to the line, with what the source was planned
 * to bring as its target — the selector measures what arrives after tax, so aiming
 * it at the gross amount would sell the tax twice over. `shares`, when given,
 * replaces the proposed count.
 */
export function proposeRsuSale(input: {
  readonly rsu: RsuContext;
  readonly line: RsuLine;
  /** The source's gross amount. */
  readonly amount: Money;
  readonly price: SharePrice;
  readonly on: CalendarDate;
  readonly shares: number | null;
}): RsuProposal {
  const { rsu, line, price, on } = input;
  if (input.amount.currency !== price.currency) {
    throw new CreateProjectRefusedError(`מחיר המכירה הוא ב־${input.amount.currency}`);
  }
  if (price.tenThousandths <= 0) throw new CreateProjectRefusedError("מחיר המכירה גדול מאפס");
  const target = subtract(input.amount, rsuTax(input.amount, line, rsu.rates));
  const position = narrowToLine(readPosition({ ...rsu.records, asOf: on, currency: price.currency }), line);
  const available = position.lots.reduce((total, lot) => total + lot.remainingShares, 0);
  const selection: LotSelection = selectLots({ position, target, targetDate: on, salePrice: price, rates: rsu.rates, fees: rsu.fees });
  const proposedShares = selection.allocations.reduce((total, allocation) => total + allocation.shares, 0);

  const shares = input.shares ?? proposedShares;
  if (!Number.isSafeInteger(shares) || shares < 0) throw new CreateProjectRefusedError("מספר המניות הוא מספר שלם");
  if (shares > available) {
    throw new CreateProjectRefusedError(`בשורה "${RSU_LINE_NAMES[line]}" יש ${available} מניות`);
  }
  const allocations = shares === proposedShares ? selection.allocations : allocationFor(selection.allocations, position.lots, shares);
  return {
    line,
    target,
    proposedShares,
    availableShares: available,
    allocations,
    sale: sellShares({ allocations, salePrice: price, soldOn: on, rates: rsu.rates, fees: rsu.fees }),
    reachesTarget: selection.reachesTarget,
  };
}

// --- which sources are ready ---------------------------------------------------------

export interface Readiness {
  readonly ready: boolean;
  /** Why not, in a few words, or null when it is ready. */
  readonly why: string | null;
}

/** What a source's readiness is read against. */
export interface ReadinessContext {
  readonly plans: readonly SavingsPlan[];
  readonly movements: readonly SavingsMovement[];
  readonly accounts: readonly MapAccount[];
  readonly balances: BalanceState;
  /** Each RSU line's value today, or null when the RSU page has no price. */
  readonly rsu: { readonly qualified: Money; readonly unqualified: Money } | null;
  readonly today: CalendarDate;
}

/**
 * Whether a source can be confirmed now.
 *
 * - **A Savings Plan** is ready once it is no longer saving — its target reached
 *   or its period over — and holds something. A running plan stays linked to the
 *   Project, and its Withdrawal later becomes a leg.
 * - **A fund withdrawal** is ready while the fund holds its amount.
 * - **An RSU sale** is ready while its line has a price and shares.
 * - **A loan and another source** are always ready.
 */
export function readinessOf(source: FundingSource, context: ReadinessContext): Readiness {
  switch (source.kind) {
    case "savings_plan": {
      const plan = context.plans.find((candidate) => candidate.id === source.planId);
      if (plan === undefined) return { ready: false, why: "התוכנית אינה קיימת" };
      const status = planStatus(plan, context.movements, context.today);
      const saved = savedSoFar(plan, context.movements);
      if (status === "archived") return { ready: false, why: "התוכנית נמשכה" };
      if (status === "active") return { ready: false, why: `ממשיכה לחסוך · נחסכו ${whole(saved)}` };
      if (isZero(saved) || isNegative(saved)) return { ready: false, why: "לא נחסך דבר" };
      return { ready: true, why: null };
    }
    case "fund_withdrawal": {
      const account = context.accounts.find((candidate) => candidate.id === source.accountId);
      if (account === undefined || account.closedOn !== null) return { ready: false, why: "הקרן סגורה" };
      const balance = balanceOn(account, context.balances.updates, context.today, context.balances.positions)?.amount ?? zero(account.currency);
      if (compare(balance, source.amount) < 0) return { ready: false, why: `ב${account.name} יש ${whole(balance)}` };
      return { ready: true, why: null };
    }
    case "rsu_sale": {
      if (context.rsu === null) return { ready: false, why: "אין מחיר מניה" };
      const value = context.rsu[source.line];
      if (isZero(value)) return { ready: false, why: `אין מניות ב"${RSU_LINE_NAMES[source.line]}"` };
      return { ready: true, why: null };
    }
    case "loan":
    case "other":
      return { ready: true, why: null };
  }
}

// --- creating the Project ------------------------------------------------------------

/**
 * One confirmed source, as the household confirmed it: what it actually brought,
 * in its own currency, and the rate it was converted at where that differs from the
 * Project's. An RSU source names the sale price and, optionally, a share count
 * other than the proposed one.
 */
export interface SourceConfirmation {
  readonly sourceId: string;
  /** What it brought: every kind but an RSU sale. */
  readonly amount: Money | null;
  /** The rate, when the source's currency is not the Project's. */
  readonly rate: ExchangeRate | null;
  /** An RSU sale's price a share. */
  readonly price: SharePrice | null;
  /** An RSU sale's share count, or null for the proposed one. */
  readonly shares: number | null;
}

export interface CreateProjectInput {
  readonly planned: PlannedProject;
  /** The new Project's id. */
  readonly projectId: string;
  /** Every existing Project's name: a Project's name is its own. */
  readonly projectNames: readonly string[];
  /** Every Funding Source; the Planned Project's own are picked out. */
  readonly sources: readonly FundingSource[];
  readonly confirmations: readonly SourceConfirmation[];
  readonly plans: readonly SavingsPlan[];
  readonly movements: readonly SavingsMovement[];
  readonly accounts: readonly MapAccount[];
  readonly balances: BalanceState;
  /** Every Planned Project's claim on a fund. */
  readonly projectEarmarks: readonly ProjectEarmark[];
  /** The RSU page's records and rates; null when there are none. */
  readonly rsu: RsuContext | null;
  /** The day the money moved: the Project starts on it. */
  readonly on: CalendarDate;
  readonly today: CalendarDate;
  /** A Total Cost typed instead of the sum of the legs, or null. */
  readonly totalCost: Money | null;
  readonly newId: () => string;
}

export interface CreatedProject {
  readonly plannedProjectId: string;
  readonly project: Project;
  readonly legs: readonly FundingLeg[];
  readonly totalCost: Money;
  /** Whole rows to write for the day, one per fund money left. */
  readonly balances: readonly BalanceUpdate[];
  /** A confirmed plan's Withdrawal and releases. */
  readonly movements: readonly SavingsMovement[];
  readonly movementRows: readonly { readonly movementId: string; readonly row: MovementRow }[];
  /** Confirmed plans, now in the archive. */
  readonly archived: readonly { readonly planId: string; readonly on: CalendarDate }[];
  /** Each lot's part of each RSU sale. */
  readonly sales: readonly Sale[];
  /** Every plan the Planned Project had, now linked to the Project too. */
  readonly linkedPlanIds: readonly string[];
  readonly confirmedSourceIds: readonly string[];
  /** Every fund Earmark the Planned Project held: the confirmed ones spent, the rest back to פנוי. */
  readonly releasedEarmarks: readonly ProjectEarmark[];
  /** Sources neither confirmed nor a plan: they stay on the Planned Project as its record. */
  readonly leftOnRecord: readonly string[];
}

/** The leg's rate: the one confirmed where the currencies differ, none where they do not. */
function legRate(currency: Currency, project: Project, rate: ExchangeRate | null, what: string): ExchangeRate | null {
  if (currency === project.currency) return null;
  if (rate === null) throw new CreateProjectRefusedError(`ל${what} חסר שער המרה`);
  const names = (rate.from === currency && rate.to === project.currency) || (rate.from === project.currency && rate.to === currency);
  if (!names || !(rate.rate > 0)) throw new CreateProjectRefusedError(`השער של ${what} אינו בין ${currency} ל־${project.currency}`);
  return rate;
}

function positiveAmount(amount: Money | null, what: string): Money {
  if (amount === null || isNegative(amount) || isZero(amount)) throw new CreateProjectRefusedError(`ל${what} יש להקליד סכום גדול מאפס`);
  return amount;
}

/** The rows as they stand after some were written for the day. */
function afterRows(state: BalanceState, rows: readonly BalanceUpdate[]): BalanceState {
  const replaced = (update: BalanceUpdate) => rows.some((row) => row.accountId === update.accountId && datesEqual(row.on, update.on));
  return { ...state, updates: [...state.updates.filter((update) => !replaced(update)), ...rows] };
}

/** A later row would hide what moved today: it is the truth, so it is updated first. */
function requireNothingLater(state: BalanceState, account: MapAccount, on: CalendarDate): void {
  const later = accountRows(state, account.id).find((row) => compareDates(row.on, on) > 0);
  if (later !== undefined) {
    throw new CreateProjectRefusedError(`ל${account.name} יש יתרה מ־${formatDate(later.on)}; התאריך הוא אותו יום או אחריו`);
  }
}

/** A plan's Withdrawal of `total`, drawn from its Earmarks in order. */
function spread(prefill: readonly FundWithdrawal[], total: Money): readonly FundWithdrawal[] {
  let left = total;
  return prefill.map((share) => {
    const take = compare(share.amount, left) <= 0 ? share.amount : left;
    left = subtract(left, take);
    return { accountId: share.accountId, amount: take };
  });
}

export function createProject(input: CreateProjectInput): CreatedProject {
  const { planned, on } = input;
  if (compareDates(on, input.today) > 0) throw new CreateProjectRefusedError("התאריך עוד לא הגיע");
  if (input.projectNames.some((name) => name.trim() === planned.name)) {
    throw new CreateProjectRefusedError(`כבר יש פרויקט בשם ${planned.name}`);
  }

  const own = input.sources.filter((source) => source.plannedProjectId === planned.id);
  const confirmed = new Map<string, SourceConfirmation>();
  for (const confirmation of input.confirmations) {
    if (!own.some((source) => source.id === confirmation.sourceId)) throw new CreateProjectRefusedError("המקור אינו של הפרויקט");
    if (confirmed.has(confirmation.sourceId)) throw new CreateProjectRefusedError("מקור אושר פעמיים");
    confirmed.set(confirmation.sourceId, confirmation);
  }
  if (confirmed.size === 0) throw new CreateProjectRefusedError("יש לאשר לפחות מקור אחד");

  const project = buildProject(input.projectId, { name: planned.name, currency: planned.currency, accountId: null, startedOn: on });

  let state = input.balances;
  let movements = [...input.movements];
  let claims = [...input.projectEarmarks];
  const sales: Sale[] = [];
  const legs: FundingLeg[] = [];
  const balances: BalanceUpdate[] = [];
  const newMovements: SavingsMovement[] = [];
  const movementRows: { movementId: string; row: MovementRow }[] = [];
  const archived: { planId: string; on: CalendarDate }[] = [];

  const leg = (source: string, amount: Money, rate: ExchangeRate | null): FundingLeg => {
    const built = buildFundingLeg(
      input.newId(),
      { projectId: project.id, source: source.slice(0, 60), amount, rate: legRate(amount.currency, project, rate, source), paidOn: on },
      project,
    );
    legs.push(built);
    return built;
  };

  for (const source of own) {
    const confirmation = confirmed.get(source.id);
    if (confirmation === undefined) continue;
    switch (source.kind) {
      case "fund_withdrawal": {
        const account = input.accounts.find((candidate) => candidate.id === source.accountId);
        if (account === undefined || account.closedOn !== null) throw new CreateProjectRefusedError("הקרן סגורה");
        const amount = positiveAmount(confirmation.amount, account.name);
        if (amount.currency !== account.currency) throw new CreateProjectRefusedError(`הסכום הוא במטבע של ${account.name}`);
        requireNothingLater(state, account, on);
        // Its own Earmark, and whatever no one else claims.
        const balance = balanceOn(account, state.updates, on, state.positions)?.amount ?? zero(account.currency);
        const breakdown = fundBreakdown(balance, earmarksIn(account.id, movements, claims));
        const allowed = add(source.amount, breakdown.free);
        if (compare(amount, allowed) > 0) {
          throw new CreateProjectRefusedError(`מ${account.name} אפשר למשוך עד ${whole(allowed)}: הייעוד ועוד הפנוי`);
        }
        const written = addToDay(accountRows(state, account.id), on, negate(amount), account.name);
        if (isNegative(written.row.amount)) {
          throw new CreateProjectRefusedError(`ב${account.name} יש ${whole(written.before)}, והמשיכה היא ${whole(amount)}`);
        }
        const row: BalanceUpdate = { accountId: account.id, on, amount: written.row.amount, contribution: written.row.contribution };
        balances.push(row);
        state = afterRows(state, [row]);
        // Spent: the Earmark goes with the money, so the next source reads the fund without it.
        const spent = claims.findIndex(
          (claim) => claim.plannedProjectId === planned.id && claim.accountId === account.id && compare(claim.amount, source.amount) === 0,
        );
        if (spent >= 0) claims = [...claims.slice(0, spent), ...claims.slice(spent + 1)];
        leg(account.name, amount, confirmation.rate);
        break;
      }
      case "savings_plan": {
        const plan = input.plans.find((candidate) => candidate.id === source.planId);
        if (plan === undefined) throw new CreateProjectRefusedError("התוכנית אינה קיימת");
        const readiness = readinessOf(source, { plans: input.plans, movements, accounts: input.accounts, balances: state, rsu: null, today: on });
        if (!readiness.ready) throw new CreateProjectRefusedError(`${plan.name}: ${readiness.why ?? "אינה מוכנה"}`);
        const saved = savedSoFar(plan, movements);
        const amount = positiveAmount(confirmation.amount, plan.name);
        if (compare(amount, saved) > 0) throw new CreateProjectRefusedError(`${plan.name} חסכה ${whole(saved)}`);
        const amounts = spread(withdrawalPrefill(plan, movements), amount);
        for (const share of amounts) {
          const account = input.accounts.find((candidate) => candidate.id === share.accountId);
          if (account !== undefined && !isZero(share.amount)) requireNothingLater(state, account, on);
        }
        const outcome = withdraw(
          {
            plan,
            accounts: input.accounts,
            on,
            amounts,
            newId: input.newId,
            into: {
              project,
              totalCost: null,
              rate: legRate("ILS", project, confirmation.rate, plan.name),
              legId: input.newId(),
              source: planLegSource(plan),
            },
          },
          movements,
          state,
        );
        if (outcome.leg !== null) legs.push(outcome.leg);
        balances.push(...outcome.balances);
        state = afterRows(state, outcome.balances);
        movements = [...movements, ...outcome.movements];
        newMovements.push(...outcome.movements);
        movementRows.push(...outcome.rows);
        archived.push({ planId: plan.id, on: outcome.archivedOn });
        break;
      }
      case "rsu_sale": {
        if (input.rsu === null) throw new CreateProjectRefusedError("אין מניות בעמוד ה־RSU");
        if (confirmation.price === null) throw new CreateProjectRefusedError("יש להקליד את מחיר המכירה למניה");
        const proposal = proposeRsuSale({
          rsu: { ...input.rsu, records: { ...input.rsu.records, sales: [...input.rsu.records.sales, ...sales] } },
          line: source.line,
          amount: source.amount,
          price: confirmation.price,
          on,
          shares: confirmation.shares,
        });
        if (proposal.sale.shares === 0) throw new CreateProjectRefusedError("יש למכור לפחות מניה אחת");
        for (const allocation of proposal.allocations) {
          const vest = allocation.lot.vest;
          requireWithinLot({ vest, sales: [...input.rsu.records.sales, ...sales], additionalShares: allocation.shares });
          sales.push(buildSale(input.newId(), { vestId: vest.id, soldOn: on, shares: allocation.shares, price: confirmation.price }, vest));
        }
        const net = proposal.sale.netProceeds;
        if (isNegative(net) || isZero(net)) throw new CreateProjectRefusedError("המכירה אינה מכניסה דבר אחרי מס ועמלות");
        leg(`RSU · ${RSU_LINE_NAMES[source.line]}`, net, confirmation.rate);
        break;
      }
      case "loan": {
        const amount = positiveAmount(confirmation.amount, source.lender);
        leg(`הלוואה · ${source.lender}`, amount, confirmation.rate);
        break;
      }
      case "other": {
        const name = source.note ?? "אחר";
        leg(name, positiveAmount(confirmation.amount, name), confirmation.rate);
        break;
      }
    }
  }

  // The Total Cost: the legs, in the Project's currency, unless one was typed.
  const sum = legs.reduce((total, one) => add(total, legInPotCurrency(one, project)), zero(project.currency));
  const totalCost = input.totalCost ?? sum;
  if (totalCost.currency !== project.currency) throw new CreateProjectRefusedError(`העלות הכוללת היא ב־${project.currency}`);
  if (isNegative(totalCost)) throw new CreateProjectRefusedError("העלות הכוללת אינה שלילית");

  // One row per fund per day: the last write of each is the row.
  const rows = new Map<string, BalanceUpdate>();
  for (const row of balances) rows.set(`${row.accountId}|${dateKey(row.on)}`, row);

  const planIds = new Set([
    ...own.flatMap((source) => (source.kind === "savings_plan" ? [source.planId] : [])),
    ...input.plans.filter((plan) => plan.plannedProjectId === planned.id).map((plan) => plan.id),
  ]);

  return {
    plannedProjectId: planned.id,
    project,
    legs,
    totalCost,
    balances: [...rows.values()],
    movements: newMovements,
    movementRows,
    archived,
    sales,
    linkedPlanIds: [...planIds],
    confirmedSourceIds: [...confirmed.keys()],
    releasedEarmarks: input.projectEarmarks.filter((claim) => claim.plannedProjectId === planned.id),
    leftOnRecord: own
      .filter((source) => !confirmed.has(source.id) && source.kind !== "savings_plan" && source.kind !== "fund_withdrawal")
      .map((source) => source.id),
  };
}
