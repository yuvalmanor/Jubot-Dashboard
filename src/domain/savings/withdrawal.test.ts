import { describe, expect, it } from "vitest";

import { type Money, money, subtract } from "@/domain/money/money";
import { snapshotTotal } from "@/domain/snapshot/snapshot";
import { type CalendarDate, calendarDate, datesEqual } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";
import { buildMapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { buildMapPosition } from "@/domain/where-is-the-money/position";
import { type RestatementSources, restateOn, restatedAccounts } from "@/domain/where-is-the-money/restatement";
import { accountReturnInput, returnsBetween } from "@/domain/where-is-the-money/returns";

import { type BalanceState, DepositRefusedError, afterDeposit, canUndo, deposit, undoDeposit } from "./deposit";
import { earmarkedFunds, earmarksIn, fundBreakdown } from "./earmarks";
import { type SavingsMovement, buildSavingsPlan, planCard, planStatus, savedSoFar } from "./savings-plan";
import { WithdrawalRefusedError, withdraw, withdrawalPrefill } from "./withdrawal";

const ILS = (shekels: number) => money(shekels * 100, "ILS");
const day = (month: number, date: number): CalendarDate => calendarDate(2026, month, date);
const TODAY = day(12, 13);
const OPENED = calendarDate(2025, 1, 1);

const fund = (id: string, name: string) =>
  buildMapAccount(id, { name, currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED });
const checking = fund("checking", 'עו"ש');
const ayalon = fund("ayalon", "איילון");
const mor = fund("mor", "מור");
const ibi = buildMapAccount("ibi", { name: "IBI", currency: "ILS", bucket: "investments", assetClass: "capital_market", openedOn: OPENED });
const acwi = buildMapPosition("acwi", { accountId: "ibi", name: "ACWI" });
const ACCOUNTS = [checking, ayalon, mor, ibi];

const car = buildSavingsPlan("car", {
  name: "רכב",
  monthly: ILS(20_000),
  target: ILS(120_000),
  months: 6,
  startMonth: calendarMonth(2026, 7),
  accountId: "ayalon",
  accountIds: ["ayalon", "mor"],
});
const emergency = buildSavingsPlan("emergency", { name: "חירום", monthly: ILS(2_000), startMonth: calendarMonth(2026, 7), accountId: "ayalon" });
const investing = buildSavingsPlan("investing", { name: "השקעות", monthly: ILS(10_000), startMonth: calendarMonth(2026, 1), accountId: "ibi" });

const move = (id: string, planId: string, accountId: string, shekels: number, on: CalendarDate, kind: SavingsMovement["kind"] = "deposit"): SavingsMovement => ({
  id,
  planId,
  kind,
  accountId,
  on,
  amount: ILS(shekels),
});

/** The car is full: 80,000 in איילון and 40,000 in מור. The emergency fund holds 50,000 of איילון. */
const MOVEMENTS = [
  move("e0", "emergency", "ayalon", 50_000, day(7, 1), "opening"),
  move("c1", "car", "ayalon", 40_000, day(8, 10)),
  move("c2", "car", "mor", 40_000, day(9, 10)),
  move("c3", "car", "ayalon", 40_000, day(10, 10)),
  move("i1", "investing", "ibi", 10_000, day(11, 10)),
];

const row = (accountId: string, on: CalendarDate, amount: Money, contribution: Money | null = null): BalanceUpdate => ({
  accountId,
  on,
  amount,
  contribution,
});

const STATE: BalanceState = {
  updates: [row("checking", day(12, 1), ILS(30_000)), row("ayalon", day(12, 1), ILS(133_000)), row("mor", day(11, 20), ILS(41_000))],
  positions: { positions: [acwi], updates: [{ positionId: "acwi", on: day(11, 10), amount: ILS(60_000) }] },
};

function sources(state: BalanceState): RestatementSources {
  return {
    accounts: ACCOUNTS,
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

function householdTotal(state: BalanceState, on: CalendarDate): Money {
  const from = sources(state);
  return snapshotTotal(restateOn(from, on), restatedAccounts(from, on), "ILS");
}

function written(state: BalanceState, balances: readonly BalanceUpdate[]): BalanceState {
  const replaced = (update: BalanceUpdate) => balances.some((next) => next.accountId === update.accountId && datesEqual(next.on, update.on));
  return { ...state, updates: [...state.updates.filter((update) => !replaced(update)), ...balances] };
}

let ids = 0;
const newId = () => `w${++ids}`;

describe("withdrawing a car bought for less than its target", () => {
  const outcome = withdraw(
    {
      plan: car,
      accounts: ACCOUNTS,
      on: TODAY,
      amounts: [
        { accountId: "ayalon", amount: ILS(75_000) },
        { accountId: "mor", amount: ILS(35_000) },
      ],
      newId,
    },
    MOVEMENTS,
    STATE,
  );
  const after = written(STATE, outcome.balances);
  const movements = [...MOVEMENTS, ...outcome.movements];

  it("prefills each fund from the plan's Earmarks", () => {
    expect(withdrawalPrefill(car, MOVEMENTS)).toEqual([
      { accountId: "ayalon", amount: ILS(80_000) },
      { accountId: "mor", amount: ILS(40_000) },
    ]);
  });

  it("lowers each fund with a negative Contribution", () => {
    expect(outcome.balances).toEqual([
      row("ayalon", TODAY, ILS(58_000), ILS(-75_000)),
      row("mor", TODAY, ILS(6_000), ILS(-35_000)),
    ]);
  });

  it("lowers the household total by exactly what was withdrawn", () => {
    expect(outcome.withdrawn).toEqual(ILS(110_000));
    expect(householdTotal(after, TODAY)).toEqual(subtract(householdTotal(STATE, TODAY), ILS(110_000)));
  });

  it("reads as a Contribution in the returns, not a loss", () => {
    const from = day(12, 2);
    const lines = ACCOUNTS.flatMap((account) => {
      const line = accountReturnInput(account, { updates: after.updates, standing: [], positions: after.positions }, from, TODAY);
      return line === null ? [] : [line];
    });
    const result = returnsBetween({ lines, from, to: TODAY, rateFrom: null, rateTo: null });
    expect(result.total.change).toEqual(ILS(-110_000));
    expect(result.total.contributions).toEqual(ILS(-110_000));
    expect(result.total.return).toEqual(ILS(0));
  });

  it("releases what the Earmarks had left to פנוי, and empties the plan", () => {
    expect(outcome.released).toEqual(ILS(10_000));
    expect(outcome.movements.filter((movement) => movement.kind === "release").map((movement) => movement.amount)).toEqual([
      ILS(-5_000),
      ILS(-5_000),
    ]);
    expect(savedSoFar(car, movements)).toEqual(ILS(0));
    expect(fundBreakdown(ILS(58_000), earmarksIn("ayalon", movements))).toMatchObject({ earmarked: ILS(50_000), free: ILS(8_000) });
    expect(fundBreakdown(ILS(6_000), earmarksIn("mor", movements))).toMatchObject({ earmarked: ILS(0), free: ILS(6_000) });
  });

  it("moves the plan to the archive", () => {
    expect(outcome.archivedOn).toEqual(TODAY);
    expect(planStatus({ ...car, archivedOn: outcome.archivedOn }, movements, TODAY)).toBe("archived");
  });

  it("keeps the funds it used on לפי קרן, the remainder there as פנוי, and the card reads what left", () => {
    const archived = { ...car, archivedOn: outcome.archivedOn };
    const funds = earmarkedFunds({
      accounts: ACCOUNTS,
      updates: after.updates,
      positions: after.positions,
      plans: [archived, emergency, investing],
      movements,
      today: TODAY,
    });
    expect(funds.map((fund) => [fund.account.id, fund.breakdown.free])).toEqual([
      ["ayalon", ILS(8_000)],
      ["mor", ILS(6_000)],
    ]);
    expect(planCard(archived, movements, TODAY)).toMatchObject({ status: "archived", withdrawn: ILS(110_000), saved: ILS(0) });
  });

  it("leaves every other plan's Earmark alone", () => {
    expect(savedSoFar(emergency, movements)).toEqual(ILS(50_000));
  });
});

describe("what a withdrawal refuses", () => {
  const request = (amounts: { accountId: string; amount: Money }[]) => ({ plan: car, accounts: ACCOUNTS, on: TODAY, amounts, newId });

  it("refuses more than the plan's Earmark in a fund", () => {
    expect(() => withdraw(request([{ accountId: "ayalon", amount: ILS(80_001) }]), MOVEMENTS, STATE)).toThrow(WithdrawalRefusedError);
  });

  it("refuses to take a fund below nought", () => {
    const fallen = written(STATE, [row("mor", day(12, 5), ILS(30_000))]);
    expect(() => withdraw(request([{ accountId: "mor", amount: ILS(40_000) }]), MOVEMENTS, fallen)).toThrow(WithdrawalRefusedError);
  });

  it("refuses a plan already withdrawn", () => {
    expect(() => withdraw({ ...request([]), plan: { ...car, archivedOn: day(12, 1) } }, MOVEMENTS, STATE)).toThrow(WithdrawalRefusedError);
  });

  it("releases a brokerage plan without paying anything out of its Positions", () => {
    const ended = withdraw({ plan: investing, accounts: ACCOUNTS, on: TODAY, amounts: [], newId }, MOVEMENTS, STATE);
    expect(ended.balances).toEqual([]);
    expect(ended.released).toEqual(ILS(10_000));
    expect(() =>
      withdraw({ plan: investing, accounts: ACCOUNTS, on: TODAY, amounts: [{ accountId: "ibi", amount: ILS(1_000) }], newId }, MOVEMENTS, STATE),
    ).toThrow(WithdrawalRefusedError);
  });
});

describe("a withdrawal on a day that already has a row", () => {
  it("adds to that row's amount and Contribution", () => {
    const typed = written(STATE, [row("mor", TODAY, ILS(41_200), ILS(1_000))]);
    const outcome = withdraw({ plan: car, accounts: ACCOUNTS, on: TODAY, amounts: [{ accountId: "mor", amount: ILS(40_000) }], newId }, MOVEMENTS, typed);
    expect(outcome.balances).toEqual([row("mor", TODAY, ILS(1_200), ILS(-39_000))]);
    expect(outcome.rows[0]?.row.rowCreated).toBe(false);
  });
});

describe("a Deposit undone after its plan was withdrawn", () => {
  it("is refused, so the plan never holds less than nothing", () => {
    const source = { ...STATE, updates: [...STATE.updates, row("checking", TODAY, ILS(30_000))] };
    const made = deposit({ id: "d1", plan: car, account: ayalon, source: checking, on: TODAY, amount: ILS(5_000) }, source);
    const state = afterDeposit(source, made);
    const withDeposit = [...MOVEMENTS, made.deposit.movement];
    const out = withdraw({ plan: car, accounts: ACCOUNTS, on: TODAY, amounts: [], newId }, withDeposit, state);
    const movements = [...withDeposit, ...out.movements];
    expect(canUndo(made.deposit, TODAY, movements)).toBe(false);
    expect(() => undoDeposit(made.deposit, state, TODAY, movements)).toThrow(DepositRefusedError);
    expect(canUndo(made.deposit, TODAY, withDeposit)).toBe(true);
  });
});
