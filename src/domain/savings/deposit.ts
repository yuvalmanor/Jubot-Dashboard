/**
 * Deposit (הפקדה) — moving money from the עו"ש into a plan's Account, marked once.
 *
 * Framework-free per ADR 0004.
 *
 * One function takes the plan, its Account (or, for a brokerage Account, an amount
 * per Position), the day and the dated balances, and returns as one value every
 * change the Deposit makes: the fund's new row (or the Positions'), the עו"ש's new
 * row, and the movement the plan counts. The caller writes it in one transaction.
 *
 * The rules (ADR 0008):
 *
 * - **The עו"ש first.** A Deposit is refused until the עו"ש has a balance dated this
 *   month — typed in החודש or on מיפוי, either counts.
 * - **Paired Contributions.** The fund rises by X with +X noted as a Contribution,
 *   and the עו"ש falls by X with −X noted. The household total on מיפוי does not
 *   move, and the whole's return does not read a transfer as a loss.
 * - **One row per holder per day.** A Deposit on a day that already has a row — the
 *   עו"ש typed minutes earlier, a second plan into the same fund — adds X to that
 *   row's amount and to its Contribution instead of writing a second one.
 * - **Never an Entry.** Nothing here reaches the מאזן; its Saving is untouched.
 *
 * Undo is the inverse, and only for a Deposit dated this month: last month's
 * figures are corrected by hand, so the returns already read do not shift. Undo
 * subtracts what the Deposit added. If a later row exists for a holder, that later
 * balance is the truth, and undo removes only the Contribution from the Deposit's
 * row. A row the Deposit itself created, left with nothing noted on it, is removed.
 */

import { type Money, add, format, isNegative, isZero, negate, subtract, sum, zero } from "@/domain/money/money";
import { type CalendarDate, compareDates, dateKey, datesEqual, monthContaining } from "@/domain/time/calendar-date";
import { monthsEqual } from "@/domain/time/calendar-month";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate, PositionHistory } from "@/domain/where-is-the-money/balance-history";
import { type MapPosition, type PositionUpdate, isPositionOpenOn, positionsOf } from "@/domain/where-is-the-money/position";

import type { SavingsMovement, SavingsPlan } from "./savings-plan";

export class DepositRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DepositRefusedError";
  }
}

/** What a Deposit's rows are kept on: an Account's own rows, or a Position's. */
export type Holder = { readonly kind: "account"; readonly id: string } | { readonly kind: "position"; readonly id: string };

/** One row a Deposit added to. */
export interface MovementRow {
  readonly holder: Holder;
  readonly on: CalendarDate;
  /** Signed: +X on the fund or a Position, −X on the עו"ש. */
  readonly amount: Money;
  /** Whether the Deposit wrote the day's row, rather than adding to one already there. */
  readonly rowCreated: boolean;
}

/** A Deposit as stored: the movement the plan counts, and what it did to the balances. */
export interface RecordedDeposit {
  readonly movement: SavingsMovement;
  readonly sourceAccountId: string;
  /** The עו"ש just before this Deposit, so a confirmed row reads "עו"ש A → B". */
  readonly sourceBefore: Money;
  readonly rows: readonly MovementRow[];
}

/** The עו"ש after the Deposit: what it was, less what went out. */
export function sourceAfter(deposit: RecordedDeposit): Money {
  return subtract(deposit.sourceBefore, deposit.movement.amount);
}

/** The dated balances a Deposit reads and writes. */
export interface BalanceState {
  readonly updates: readonly BalanceUpdate[];
  readonly positions: PositionHistory;
}

/** What was typed into one Position. A new one — added from the row — starts from nothing. */
export interface PositionDeposit {
  readonly position: MapPosition;
  readonly amount: Money;
  readonly isNew?: boolean;
}

export interface DepositRequest {
  /** The movement's id. */
  readonly id: string;
  readonly plan: SavingsPlan;
  readonly account: MapAccount;
  /** The עו"ש every Deposit comes out of. */
  readonly source: MapAccount;
  /** Today, on the page. */
  readonly on: CalendarDate;
  /** For an Account without Positions. */
  readonly amount?: Money | null;
  /** For an Account with Positions: what was typed into each. */
  readonly intoPositions?: readonly PositionDeposit[];
}

/** Every change one Deposit makes, written together or not at all. */
export interface DepositOutcome {
  readonly deposit: RecordedDeposit;
  /** Whole rows to write for the day: the עו"ש, and the fund unless it has Positions. */
  readonly balances: readonly BalanceUpdate[];
  /** Whole rows to write for the day, one per Position deposited into. */
  readonly positionBalances: readonly PositionUpdate[];
  /** Positions added from the row, to be created before their rows. */
  readonly newPositions: readonly MapPosition[];
}

// --- reading the rows -------------------------------------------------------------

/** A holder's row for one day, as the Deposit and the Withdrawal read it. */
export interface Row {
  readonly on: CalendarDate;
  readonly amount: Money;
  readonly contribution: Money | null;
}

export function accountRows(state: BalanceState, accountId: string): Row[] {
  return state.updates.filter((update) => update.accountId === accountId);
}

function positionRows(state: BalanceState, positionId: string): Row[] {
  return state.positions.updates
    .filter((update) => update.positionId === positionId)
    .map((update) => ({ on: update.on, amount: update.amount, contribution: update.contribution ?? null }));
}

function rowsOf(state: BalanceState, holder: Holder): Row[] {
  return holder.kind === "account" ? accountRows(state, holder.id) : positionRows(state, holder.id);
}

function rowOn(rows: readonly Row[], on: CalendarDate): Row | null {
  return rows.find((row) => datesEqual(row.on, on)) ?? null;
}

function latestOnOrBefore(rows: readonly Row[], on: CalendarDate): Row | null {
  let latest: Row | null = null;
  for (const row of rows) {
    if (compareDates(row.on, on) > 0) continue;
    if (latest === null || compareDates(row.on, latest.on) > 0) latest = row;
  }
  return latest;
}

/**
 * Whether the עו"ש has a balance dated in the month of `today`. An update made on
 * מיפוי counts exactly as one made in החודש does: both are the same dated row.
 */
export function sourceUpdatedThisMonth(source: MapAccount, updates: readonly BalanceUpdate[], today: CalendarDate): boolean {
  const month = monthContaining(today);
  return updates.some(
    (update) =>
      update.accountId === source.id &&
      compareDates(update.on, today) <= 0 &&
      monthsEqual(monthContaining(update.on), month),
  );
}

// --- the Deposit ------------------------------------------------------------------

/** What adding to a holder's day wrote. */
export interface Written {
  readonly row: Row;
  readonly created: boolean;
  readonly before: Money;
}

/**
 * Add a signed amount to a holder's row for the day: to the row already there, or
 * to the latest balance before it in a new row. `startsEmpty` is for a Position
 * created by this very Deposit, whose balance before it is truly nothing.
 */
export function addToDay(rows: readonly Row[], on: CalendarDate, amount: Money, what: string, startsEmpty = false): Written {
  const today = rowOn(rows, on);
  if (today !== null) {
    return {
      row: { on, amount: add(today.amount, amount), contribution: add(today.contribution ?? zero(amount.currency), amount) },
      created: false,
      before: today.amount,
    };
  }
  const latest = latestOnOrBefore(rows, on);
  if (latest === null && !startsEmpty) {
    throw new DepositRefusedError(`ל${what} אין יתרה. יש להקליד אותה קודם במיפוי.`);
  }
  const before = latest?.amount ?? zero(amount.currency);
  return { row: { on, amount: add(before, amount), contribution: amount }, created: true, before };
}

function requireOpen(account: MapAccount, on: CalendarDate): void {
  if (account.closedOn !== null) throw new DepositRefusedError(`${account.name} סגור`);
  if (compareDates(on, account.openedOn) < 0) throw new DepositRefusedError(`${account.name} עוד לא נפתח ב־${dateKey(on)}`);
}

function positiveOrNothing(amount: Money, what: string): boolean {
  if (isNegative(amount)) throw new DepositRefusedError(`${what}: הפקדה אינה יכולה להיות שלילית`);
  return !isZero(amount);
}

export function deposit(request: DepositRequest, state: BalanceState): DepositOutcome {
  const { plan, account, source, on } = request;
  const currency = plan.monthly.currency;

  if (!plan.accountIds.includes(account.id)) {
    throw new DepositRefusedError(`${account.name} אינו חשבון של ${plan.name}`);
  }
  if (account.id === source.id) throw new DepositRefusedError("הפקדה מהעו״ש אל העו״ש אינה מזיזה דבר");
  if (account.currency !== currency || source.currency !== currency) {
    throw new DepositRefusedError("הפקדה היא בשקלים, מהעו״ש אל חשבון שקלי");
  }
  requireOpen(account, on);
  requireOpen(source, on);
  if (positionsOf(state.positions.positions, source.id).length > 0) {
    throw new DepositRefusedError("העו״ש מתעדכן ביתרה אחת, לא דרך החזקות");
  }
  if (!sourceUpdatedThisMonth(source, state.updates, on)) {
    throw new DepositRefusedError('עדכן קודם את העו"ש');
  }

  const open = positionsOf(state.positions.positions, account.id);
  const rows: MovementRow[] = [];
  const balances: BalanceUpdate[] = [];
  const positionBalances: PositionUpdate[] = [];
  const newPositions: MapPosition[] = [];
  let total: Money;

  if (open.length === 0 && (request.intoPositions ?? []).every((entry) => entry.isNew !== true)) {
    // A fund: one balance of its own.
    if ((request.intoPositions ?? []).length > 0) {
      throw new DepositRefusedError(`ל${account.name} אין החזקות; ההפקדה נרשמת על היתרה`);
    }
    const amount = request.amount ?? zero(currency);
    if (amount.currency !== currency || !positiveOrNothing(amount, account.name)) {
      throw new DepositRefusedError("יש להקליד סכום להפקדה");
    }
    const written = addToDay(accountRows(state, account.id), on, amount, account.name);
    balances.push({ accountId: account.id, on, amount: written.row.amount, contribution: written.row.contribution });
    rows.push({ holder: { kind: "account", id: account.id }, on, amount, rowCreated: written.created });
    total = amount;
  } else {
    // A brokerage Account: the amounts go to the Positions bought.
    if (request.amount !== undefined && request.amount !== null && !isZero(request.amount)) {
      throw new DepositRefusedError(`${account.name} מתעדכן דרך ההחזקות שלו; יש להקליד סכום לכל החזקה`);
    }
    const stated = open.filter((position) => latestOnOrBefore(positionRows(state, position.id), on) !== null);
    if (stated.length === 0) {
      // Until a Position has an amount the Account still reads its own typed
      // balance, so adding to a Position would replace that balance, not raise it.
      throw new DepositRefusedError(`להחזקות של ${account.name} עוד לא הוקלדו סכומים. יש להקליד אותם קודם במיפוי.`);
    }
    const typed = (request.intoPositions ?? []).filter((entry) => positiveOrNothing(entry.amount, entry.position.name));
    if (typed.length === 0) throw new DepositRefusedError("יש להקליד סכום לפחות בהחזקה אחת");
    const seen = new Set<string>();
    for (const entry of typed) {
      const { position } = entry;
      if (seen.has(position.id)) throw new DepositRefusedError(`${position.name} הוקלדה פעמיים`);
      seen.add(position.id);
      if (position.accountId !== account.id) throw new DepositRefusedError(`${position.name} אינה החזקה של ${account.name}`);
      if (entry.amount.currency !== currency) throw new DepositRefusedError("הפקדה היא בשקלים");
      if (entry.isNew === true) {
        newPositions.push(position);
      } else if (!open.some((candidate) => candidate.id === position.id) || !isPositionOpenOn(position, on)) {
        throw new DepositRefusedError(`${position.name} הוסרה`);
      }
      const written = addToDay(positionRows(state, position.id), on, entry.amount, position.name, entry.isNew === true);
      positionBalances.push({ positionId: position.id, on, amount: written.row.amount, contribution: written.row.contribution });
      rows.push({ holder: { kind: "position", id: position.id }, on, amount: entry.amount, rowCreated: written.created });
    }
    total = sum(
      typed.map((entry) => entry.amount),
      currency,
    );
  }

  const fromSource = addToDay(accountRows(state, source.id), on, negate(total), source.name);
  if (isNegative(fromSource.row.amount)) {
    // Money moved between our own accounts cannot leave more than was there.
    throw new DepositRefusedError(
      `אין מספיק בעו"ש: יש ${format(fromSource.before)}, וההפקדה היא ${format(total)}. ` +
        "אם העו״ש עודכן מאז, יש לעדכן אותו קודם.",
    );
  }
  balances.push({ accountId: source.id, on, amount: fromSource.row.amount, contribution: fromSource.row.contribution });
  rows.push({ holder: { kind: "account", id: source.id }, on, amount: negate(total), rowCreated: fromSource.created });

  return {
    deposit: {
      movement: { id: request.id, planId: plan.id, kind: "deposit", accountId: account.id, on, amount: total },
      sourceAccountId: source.id,
      sourceBefore: fromSource.before,
      rows,
    },
    balances,
    positionBalances,
    newPositions,
  };
}

/**
 * The balances as they stand once a Deposit is written, so several Deposits in one
 * tap ("confirm all") each read what the one before left, and the last write is
 * never a stale one.
 */
export function afterDeposit(state: BalanceState, outcome: DepositOutcome): BalanceState {
  const replacesAccount = (update: BalanceUpdate) =>
    outcome.balances.some((row) => row.accountId === update.accountId && datesEqual(row.on, update.on));
  const replacesPosition = (update: PositionUpdate) =>
    outcome.positionBalances.some((row) => row.positionId === update.positionId && datesEqual(row.on, update.on));
  return {
    updates: [...state.updates.filter((update) => !replacesAccount(update)), ...outcome.balances],
    positions: {
      positions: [...state.positions.positions, ...outcome.newPositions],
      updates: [...state.positions.updates.filter((update) => !replacesPosition(update)), ...outcome.positionBalances],
    },
  };
}

// --- undo ---------------------------------------------------------------------------

/** Every change one undo makes, written together or not at all. */
export interface UndoOutcome {
  readonly movementId: string;
  readonly balances: readonly BalanceUpdate[];
  readonly balanceDeletes: readonly { readonly accountId: string; readonly on: CalendarDate }[];
  readonly positionBalances: readonly PositionUpdate[];
  readonly positionDeletes: readonly { readonly positionId: string; readonly on: CalendarDate }[];
  /**
   * Rows this Deposit created that stay, because another Deposit's money is still
   * on them: that Deposit becomes the one whose undo may remove the row.
   */
  readonly handOvers: readonly { readonly holder: Holder; readonly on: CalendarDate }[];
}

/** Whether the plan's money was already withdrawn: its Earmarks were emptied. */
function withdrawn(deposit: RecordedDeposit, movements: readonly SavingsMovement[]): boolean {
  return movements.some(
    (movement) =>
      movement.planId === deposit.movement.planId && (movement.kind === "withdrawal" || movement.kind === "release"),
  );
}

/**
 * Whether a Deposit may still be undone: only in the month it was made, and only
 * while its plan was not withdrawn — undoing it then would leave the plan holding
 * less than nothing. `movements` are the plan's movements, or every plan's.
 */
export function canUndo(deposit: RecordedDeposit, today: CalendarDate, movements: readonly SavingsMovement[] = []): boolean {
  return monthsEqual(monthContaining(deposit.movement.on), monthContaining(today)) && !withdrawn(deposit, movements);
}

export function undoDeposit(
  recorded: RecordedDeposit,
  state: BalanceState,
  today: CalendarDate,
  movements: readonly SavingsMovement[] = [],
): UndoOutcome {
  if (!monthsEqual(monthContaining(recorded.movement.on), monthContaining(today))) {
    throw new DepositRefusedError("הפקדה מחודש קודם אינה מבוטלת; מתקנים אותה ידנית במיפוי");
  }
  if (withdrawn(recorded, movements)) {
    throw new DepositRefusedError("הכסף של התוכנית כבר נמשך; ההפקדה אינה מבוטלת");
  }

  const balances: BalanceUpdate[] = [];
  const balanceDeletes: { accountId: string; on: CalendarDate }[] = [];
  const positionBalances: PositionUpdate[] = [];
  const positionDeletes: { positionId: string; on: CalendarDate }[] = [];
  const handOvers: { holder: Holder; on: CalendarDate }[] = [];

  for (const touched of recorded.rows) {
    const rows = rowsOf(state, touched.holder);
    const current = rowOn(rows, touched.on);
    if (current === null) continue;
    const later = rows.some((row) => compareDates(row.on, touched.on) > 0);

    const contribution = subtract(current.contribution ?? zero(touched.amount.currency), touched.amount);
    // A later balance is the truth: the Deposit's money is no longer this row's to take back.
    const amount = later ? current.amount : subtract(current.amount, touched.amount);
    const noted = isZero(contribution) ? null : contribution;

    if (!later && touched.rowCreated && noted === null) {
      if (touched.holder.kind === "account") balanceDeletes.push({ accountId: touched.holder.id, on: touched.on });
      else positionDeletes.push({ positionId: touched.holder.id, on: touched.on });
      continue;
    }
    if (touched.holder.kind === "account") {
      balances.push({ accountId: touched.holder.id, on: touched.on, amount, contribution: noted });
    } else {
      positionBalances.push({ positionId: touched.holder.id, on: touched.on, amount, contribution: noted });
    }
    if (touched.rowCreated) handOvers.push({ holder: touched.holder, on: touched.on });
  }

  return { movementId: recorded.movement.id, balances, balanceDeletes, positionBalances, positionDeletes, handOvers };
}

// --- confirm all --------------------------------------------------------------------

/** A row of החודש as typed, before it is confirmed. */
export interface PendingRow {
  readonly planId: string;
  /** Whether the plan's Account is updated through Positions. */
  readonly brokerage: boolean;
  /** The fund row's amount, prefilled with the plan's monthly amount. */
  readonly amount: Money | null;
  /** The brokerage row's typed amounts, one per Position. */
  readonly typed: readonly (Money | null)[];
}

/**
 * Which rows "confirm all" confirms: every row with an amount. A brokerage row
 * nobody typed into is skipped, because its amounts are what was actually bought
 * and only the household knows them.
 */
export function rowsToConfirm(rows: readonly PendingRow[]): readonly PendingRow[] {
  return rows.filter((row) =>
    row.brokerage
      ? row.typed.some((amount) => amount !== null && !isZero(amount) && !isNegative(amount))
      : row.amount !== null && !isZero(row.amount) && !isNegative(row.amount),
  );
}
