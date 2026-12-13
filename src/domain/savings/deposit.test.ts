import { describe, expect, it } from "vitest";

import { type Money, money } from "@/domain/money/money";
import { snapshotTotal } from "@/domain/snapshot/snapshot";
import { type CalendarDate, calendarDate, datesEqual } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";
import { buildMapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { type PositionUpdate, buildMapPosition } from "@/domain/where-is-the-money/position";
import { type RestatementSources, restateOn, restatedAccounts } from "@/domain/where-is-the-money/restatement";
import { accountReturnInput, returnsBetween } from "@/domain/where-is-the-money/returns";

import {
  type BalanceState,
  type DepositOutcome,
  DepositRefusedError,
  type UndoOutcome,
  afterDeposit,
  canUndo,
  deposit,
  rowsToConfirm,
  sourceAfter,
  sourceUpdatedThisMonth,
  undoDeposit,
} from "./deposit";
import { buildSavingsPlan } from "./savings-plan";

const ILS = (shekels: number) => money(shekels * 100, "ILS");
const day = (month: number, date: number) => calendarDate(2026, month, date);
const TODAY = day(12, 12);
const OPENED = calendarDate(2025, 1, 1);

const checking = buildMapAccount("checking", {
  name: 'עו"ש לאומי',
  currency: "ILS",
  bucket: "liquid",
  assetClass: "cash",
  holderId: "yuval",
  openedOn: OPENED,
});
const migdal = buildMapAccount("migdal", {
  name: "קרן כספית מגדל",
  currency: "ILS",
  bucket: "liquid",
  assetClass: "cash",
  openedOn: OPENED,
});
const ibi = buildMapAccount("ibi", {
  name: "תיק IBI",
  currency: "ILS",
  bucket: "investments",
  assetClass: "capital_market",
  openedOn: OPENED,
});
const acwi = buildMapPosition("acwi", { accountId: "ibi", name: "1159235 ACWI" });
const ftse = buildMapPosition("ftse", { accountId: "ibi", name: "1209220 FTSE" });
const cash = buildMapPosition("cash", { accountId: "ibi", name: "מזומן" });

const car = buildSavingsPlan("car", {
  name: "רכב",
  monthly: ILS(20_000),
  target: ILS(120_000),
  months: 6,
  startMonth: calendarMonth(2026, 9),
  accountId: "migdal",
});
const emergency = buildSavingsPlan("emergency", {
  name: "קרן חירום",
  monthly: ILS(2_000),
  startMonth: calendarMonth(2026, 9),
  accountId: "migdal",
});
const investing = buildSavingsPlan("investing", {
  name: "תיק השקעות",
  monthly: ILS(10_000),
  startMonth: calendarMonth(2026, 1),
  accountId: "ibi",
});

const row = (accountId: string, on: CalendarDate, amount: Money, contribution: Money | null = null): BalanceUpdate => ({
  accountId,
  on,
  amount,
  contribution,
});
const prow = (positionId: string, on: CalendarDate, amount: Money): PositionUpdate => ({ positionId, on, amount });

/** November's figures, and the עו"ש typed this morning before the transfers. */
const STATE: BalanceState = {
  updates: [
    row("checking", day(11, 30), ILS(40_000)),
    row("checking", TODAY, ILS(42_000)),
    row("migdal", day(11, 15), ILS(100_000)),
  ],
  positions: {
    positions: [acwi, ftse, cash],
    updates: [prow("acwi", day(11, 1), ILS(50_000)), prow("ftse", day(11, 1), ILS(30_000)), prow("cash", day(10, 1), ILS(1_000))],
  },
};

function sources(state: BalanceState): RestatementSources {
  return {
    accounts: [checking, migdal, ibi],
    updates: state.updates,
    positions: state.positions,
    projects: [],
    totalCosts: new Map(),
    valuations: [],
    rsu: { grants: [], vests: [], sales: [] },
    rsuAccountId: null,
    rates: [],
  };
}

/** The household total on מיפוי for a date. */
function householdTotal(state: BalanceState, on: CalendarDate): Money {
  const from = sources(state);
  return snapshotTotal(restateOn(from, on), restatedAccounts(from, on), "ILS");
}

/** The whole's return between two dates, and each line's. */
function returns(state: BalanceState, from: CalendarDate, to: CalendarDate) {
  const lines = [checking, migdal, ibi].flatMap((account) => {
    const line = accountReturnInput(account, { updates: state.updates, standing: [], positions: state.positions }, from, to);
    return line === null ? [] : [line];
  });
  return returnsBetween({ lines, from, to, rateFrom: null, rateTo: null });
}

/** The balances once an undo is written. */
function afterUndo(state: BalanceState, outcome: UndoOutcome): BalanceState {
  const goneAccount = (update: BalanceUpdate) =>
    outcome.balanceDeletes.some((gone) => gone.accountId === update.accountId && datesEqual(gone.on, update.on)) ||
    outcome.balances.some((rewritten) => rewritten.accountId === update.accountId && datesEqual(rewritten.on, update.on));
  const gonePosition = (update: PositionUpdate) =>
    outcome.positionDeletes.some((gone) => gone.positionId === update.positionId && datesEqual(gone.on, update.on)) ||
    outcome.positionBalances.some((rewritten) => rewritten.positionId === update.positionId && datesEqual(rewritten.on, update.on));
  return {
    updates: [...state.updates.filter((update) => !goneAccount(update)), ...outcome.balances],
    positions: {
      positions: state.positions.positions,
      updates: [...state.positions.updates.filter((update) => !gonePosition(update)), ...outcome.positionBalances],
    },
  };
}

const intoMigdal = (amount: Money, plan = car, id = "d1", on = TODAY) =>
  ({ id, plan, account: migdal, source: checking, on, amount }) as const;

function sortedRows(state: BalanceState) {
  const key = (update: { on: CalendarDate }) => update.on.year * 10_000 + update.on.month * 100 + update.on.day;
  return {
    updates: [...state.updates]
      .map((update) => ({ ...update, contribution: update.contribution ?? null }))
      .sort((a, b) => a.accountId.localeCompare(b.accountId) || key(a) - key(b)),
    positions: [...state.positions.updates]
      .map((update) => ({ ...update, contribution: update.contribution ?? null }))
      .sort((a, b) => a.positionId.localeCompare(b.positionId) || key(a) - key(b)),
  };
}

describe("the עו\"ש comes first", () => {
  it("refuses a Deposit until the עו\"ש has a balance dated this month", () => {
    const stale: BalanceState = { ...STATE, updates: STATE.updates.filter((update) => !datesEqual(update.on, TODAY)) };
    expect(sourceUpdatedThisMonth(checking, stale.updates, TODAY)).toBe(false);
    expect(() => deposit(intoMigdal(ILS(5_000)), stale)).toThrow(DepositRefusedError);
  });

  it("counts an update typed on מיפוי earlier this month", () => {
    const typedOnTheMap: BalanceState = {
      ...STATE,
      updates: [row("checking", day(11, 30), ILS(40_000)), row("checking", day(12, 1), ILS(44_000)), row("migdal", day(11, 15), ILS(100_000))],
    };
    expect(sourceUpdatedThisMonth(checking, typedOnTheMap.updates, TODAY)).toBe(true);
    expect(deposit(intoMigdal(ILS(5_000)), typedOnTheMap).deposit.sourceBefore).toEqual(ILS(44_000));
  });

  it("refuses a Deposit larger than the עו\"ש holds, and allows one that empties it", () => {
    expect(() => deposit(intoMigdal(ILS(42_001)), STATE)).toThrow(/אין מספיק בעו"ש/);
    expect(sourceAfter(deposit(intoMigdal(ILS(42_000)), STATE).deposit)).toEqual(ILS(0));
  });

  it("counts what an earlier Deposit that day already took", () => {
    const after = afterDeposit(STATE, deposit(intoMigdal(ILS(40_000)), STATE));
    expect(() => deposit(intoMigdal(ILS(3_000), car, "d2"), after)).toThrow(DepositRefusedError);
  });
});

describe("a Deposit into a fund", () => {
  const outcome = deposit(intoMigdal(ILS(5_000)), STATE);
  const after = afterDeposit(STATE, outcome);

  it("raises the fund and lowers the עו\"ש by the same amount, with paired Contributions", () => {
    expect(outcome.balances).toEqual([
      row("migdal", TODAY, ILS(105_000), ILS(5_000)),
      row("checking", TODAY, ILS(37_000), ILS(-5_000)),
    ]);
    expect(outcome.deposit.movement).toEqual({
      id: "d1",
      planId: "car",
      kind: "deposit",
      accountId: "migdal",
      on: TODAY,
      amount: ILS(5_000),
    });
  });

  it('reads "עו"ש 42,000 → 37,000"', () => {
    expect(outcome.deposit.sourceBefore).toEqual(ILS(42_000));
    expect(sourceAfter(outcome.deposit)).toEqual(ILS(37_000));
  });

  it("leaves the household total on מיפוי unchanged", () => {
    expect(householdTotal(after, TODAY)).toEqual(householdTotal(STATE, TODAY));
  });

  it("leaves the whole's return unchanged", () => {
    expect(returns(after, day(11, 30), TODAY).total.return).toEqual(returns(STATE, day(11, 30), TODAY).total.return);
  });

  it("writes no Entry: its whole outcome is balances, Positions and the movement", () => {
    expect(Object.keys(outcome).sort()).toEqual(["balances", "deposit", "newPositions", "positionBalances"]);
  });

  it("refuses a fund nobody ever typed a balance for, and a zero amount", () => {
    const empty: BalanceState = { ...STATE, updates: STATE.updates.filter((update) => update.accountId !== "migdal") };
    expect(() => deposit(intoMigdal(ILS(5_000)), empty)).toThrow(DepositRefusedError);
    expect(() => deposit(intoMigdal(ILS(0)), STATE)).toThrow(DepositRefusedError);
  });
});

describe("a Deposit into a brokerage Account", () => {
  const outcome = deposit(
    {
      id: "d2",
      plan: investing,
      account: ibi,
      source: checking,
      on: TODAY,
      intoPositions: [
        { position: acwi, amount: ILS(3_000) },
        { position: ftse, amount: ILS(2_000) },
      ],
    },
    STATE,
  );
  const after = afterDeposit(STATE, outcome);

  it("raises each Position typed, and the עו\"ש falls by their total", () => {
    expect(outcome.positionBalances).toEqual([
      { positionId: "acwi", on: TODAY, amount: ILS(53_000), contribution: ILS(3_000) },
      { positionId: "ftse", on: TODAY, amount: ILS(32_000), contribution: ILS(2_000) },
    ]);
    expect(outcome.balances).toEqual([row("checking", TODAY, ILS(37_000), ILS(-5_000))]);
    expect(outcome.deposit.movement.amount).toEqual(ILS(5_000));
  });

  it("leaves the total unchanged, and the brokerage line's return at nought though one Position was not touched", () => {
    expect(householdTotal(after, TODAY)).toEqual(householdTotal(STATE, TODAY));
    const reading = returns(after, day(11, 30), TODAY);
    expect(reading.total.return).toEqual(returns(STATE, day(11, 30), TODAY).total.return);
    const line = reading.rows.find((candidate) => candidate.line.id === "ibi");
    expect(line?.native.contributions).toEqual(ILS(5_000));
    expect(line?.native.return).toEqual(ILS(0));
  });

  it("can add an index fund from the row, starting from nothing", () => {
    const spyi = buildMapPosition("spyi", { accountId: "ibi", name: "SPYI" });
    const added = deposit(
      { id: "d3", plan: investing, account: ibi, source: checking, on: TODAY, intoPositions: [{ position: spyi, amount: ILS(4_000), isNew: true }] },
      STATE,
    );
    expect(added.newPositions).toEqual([spyi]);
    expect(added.positionBalances).toEqual([{ positionId: "spyi", on: TODAY, amount: ILS(4_000), contribution: ILS(4_000) }]);
    expect(householdTotal(afterDeposit(STATE, added), TODAY)).toEqual(householdTotal(STATE, TODAY));
  });

  it("is refused while none of its Positions has an amount, since the Account still reads its own balance", () => {
    const unstated: BalanceState = {
      updates: [...STATE.updates, row("ibi", day(11, 1), ILS(81_000))],
      positions: { positions: [acwi, ftse], updates: [] },
    };
    expect(() =>
      deposit({ id: "d4", plan: investing, account: ibi, source: checking, on: TODAY, intoPositions: [{ position: acwi, amount: ILS(1) }] }, unstated),
    ).toThrow(DepositRefusedError);
  });
});

describe("two Deposits into one fund on one day", () => {
  const first = deposit(intoMigdal(ILS(1_000), car, "a"), STATE);
  const once = afterDeposit(STATE, first);
  const second = deposit(intoMigdal(ILS(2_000), emergency, "b"), once);
  const twice = afterDeposit(once, second);

  it("leave one row with both amounts and both Contributions", () => {
    expect(twice.updates.filter((update) => update.accountId === "migdal" && datesEqual(update.on, TODAY))).toEqual([
      row("migdal", TODAY, ILS(103_000), ILS(3_000)),
    ]);
    expect(twice.updates.filter((update) => update.accountId === "checking" && datesEqual(update.on, TODAY))).toEqual([
      row("checking", TODAY, ILS(39_000), ILS(-3_000)),
    ]);
    expect(first.deposit.rows.map((touched) => touched.rowCreated)).toEqual([true, false]);
    expect(second.deposit.rows.map((touched) => touched.rowCreated)).toEqual([false, false]);
  });

  it("undo subtracts one and leaves the other", () => {
    const undone = undoDeposit(first.deposit, twice, TODAY);
    expect(undone.balances).toEqual([
      row("migdal", TODAY, ILS(102_000), ILS(2_000)),
      row("checking", TODAY, ILS(40_000), ILS(-2_000)),
    ]);
    // The first created the fund's row; the second's money is still on it.
    expect(undone.handOvers).toEqual([{ holder: { kind: "account", id: "migdal" }, on: TODAY }]);
  });
});

describe("undo", () => {
  it("restores the fund and the עו\"ש exactly, removing the row the Deposit created", () => {
    const done = deposit(intoMigdal(ILS(5_000)), STATE);
    const after = afterDeposit(STATE, done);
    const undone = undoDeposit(done.deposit, after, TODAY);
    expect(undone.balanceDeletes).toEqual([{ accountId: "migdal", on: TODAY }]);
    const restored = afterUndo(after, undone);
    expect(sortedRows(restored)).toEqual(sortedRows(STATE));
    expect(householdTotal(restored, TODAY)).toEqual(householdTotal(STATE, TODAY));
  });

  it("restores the Positions of a brokerage Deposit", () => {
    const done = deposit(
      { id: "d5", plan: investing, account: ibi, source: checking, on: TODAY, intoPositions: [{ position: acwi, amount: ILS(3_000) }] },
      STATE,
    );
    const after = afterDeposit(STATE, done);
    expect(sortedRows(afterUndo(after, undoDeposit(done.deposit, after, TODAY)))).toEqual(sortedRows(STATE));
  });

  it("after a later typed balance removes only the Contribution", () => {
    const early: BalanceState = { ...STATE, updates: [...STATE.updates.filter((u) => !datesEqual(u.on, TODAY)), row("checking", day(12, 1), ILS(42_000))] };
    const done = deposit(intoMigdal(ILS(5_000), car, "d6", day(12, 3)), early);
    // The fund is typed again a week later; that balance is now the truth.
    const after: BalanceState = {
      ...afterDeposit(early, done),
      updates: [...afterDeposit(early, done).updates, row("migdal", day(12, 10), ILS(105_400))],
    };
    const undone = undoDeposit(done.deposit, after, TODAY);
    // The fund keeps the amount the later balance was typed over; only the +5,000 goes.
    expect(undone.balances).toEqual([row("migdal", day(12, 3), ILS(105_000), null)]);
    // The עו"ש has nothing later, so its row is the Deposit's own and goes entirely.
    expect(undone.balanceDeletes).toEqual([{ accountId: "checking", on: day(12, 3) }]);
  });

  it("refuses a previous month's Deposit", () => {
    const november: BalanceState = { ...STATE, updates: [row("checking", day(11, 1), ILS(40_000)), row("migdal", day(10, 1), ILS(90_000))] };
    const done = deposit(intoMigdal(ILS(5_000), car, "d7", day(11, 20)), november);
    expect(canUndo(done.deposit, day(11, 30))).toBe(true);
    expect(canUndo(done.deposit, TODAY)).toBe(false);
    expect(() => undoDeposit(done.deposit, afterDeposit(november, done), TODAY)).toThrow(DepositRefusedError);
  });
});

describe("confirm all", () => {
  it("confirms every row with an amount and skips a brokerage row nobody typed into", () => {
    const rows = [
      { planId: "car", brokerage: false, amount: ILS(20_000), typed: [] },
      { planId: "investing", brokerage: true, amount: null, typed: [null, null] },
      { planId: "other", brokerage: true, amount: null, typed: [null, ILS(3_000)] },
      { planId: "skipped", brokerage: false, amount: null, typed: [] },
    ];
    expect(rowsToConfirm(rows).map((pending) => pending.planId)).toEqual(["car", "other"]);
  });

  it("folds each Deposit over the עו\"ש the one before left", () => {
    let state = STATE;
    const outcomes: DepositOutcome[] = [];
    for (const [plan, amount, id] of [
      [car, ILS(20_000), "x"],
      [emergency, ILS(2_000), "y"],
    ] as const) {
      const outcome = deposit(intoMigdal(amount, plan, id), state);
      outcomes.push(outcome);
      state = afterDeposit(state, outcome);
    }
    expect(outcomes.map((outcome) => sourceAfter(outcome.deposit))).toEqual([ILS(22_000), ILS(20_000)]);
    expect(householdTotal(state, TODAY)).toEqual(householdTotal(STATE, TODAY));
  });
});
