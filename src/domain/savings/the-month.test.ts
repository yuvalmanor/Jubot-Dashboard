import { describe, expect, it } from "vitest";

import { type Money, money } from "@/domain/money/money";
import { snapshotTotal } from "@/domain/snapshot/snapshot";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";
import { buildMapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { buildMapPosition } from "@/domain/where-is-the-money/position";
import { type RestatementSources, restateOn, restatedAccounts } from "@/domain/where-is-the-money/restatement";

import { type BalanceState, afterDeposit, deposit } from "./deposit";
import { buildSavingsPlan } from "./savings-plan";
import { type TheMonthInput, readTheMonth } from "./the-month";

const ILS = (shekels: number) => money(shekels * 100, "ILS");
const day = (month: number, date: number) => calendarDate(2026, month, date);
const TODAY = day(12, 12);
const OPENED = calendarDate(2025, 1, 1);

const account = (id: string, name: string, bucket: "liquid" | "investments" = "liquid", openedOn = OPENED) =>
  buildMapAccount(id, { name, currency: "ILS", bucket, assetClass: bucket === "liquid" ? "cash" : "capital_market", openedOn });

const checking = account("checking", 'עו"ש');
const migdal = account("migdal", "מגדל");
const ibi = account("ibi", "IBI", "investments");
const acwi = buildMapPosition("acwi", { accountId: "ibi", name: "ACWI" });
const ftse = buildMapPosition("ftse", { accountId: "ibi", name: "FTSE" });

const car = buildSavingsPlan("car", { name: "רכב", monthly: ILS(20_000), target: ILS(120_000), months: 6, startMonth: calendarMonth(2026, 9), accountId: "migdal" });
const emergency = buildSavingsPlan("emergency", { name: "חירום", monthly: ILS(2_000), startMonth: calendarMonth(2026, 9), accountId: "migdal" });
const investing = buildSavingsPlan("investing", { name: "השקעות", monthly: ILS(10_000), startMonth: calendarMonth(2026, 1), accountId: "ibi" });
const archived = { ...buildSavingsPlan("old", { name: "ישן", monthly: ILS(1_000), startMonth: calendarMonth(2026, 1), accountId: "migdal" }), archivedOn: day(6, 1) };

const row = (accountId: string, on: CalendarDate, amount: Money): BalanceUpdate => ({ accountId, on, amount, contribution: null });

const STATE: BalanceState = {
  updates: [row("checking", day(11, 30), ILS(40_000)), row("checking", TODAY, ILS(42_000)), row("migdal", day(11, 15), ILS(100_000))],
  positions: {
    positions: [acwi, ftse],
    updates: [
      { positionId: "acwi", on: day(11, 1), amount: ILS(50_000) },
      { positionId: "ftse", on: day(11, 1), amount: ILS(30_000) },
    ],
  },
};

function input(overrides: Partial<TheMonthInput> = {}): TheMonthInput {
  return {
    today: TODAY,
    plans: [car, emergency, investing, archived],
    deposits: [],
    movements: (overrides.deposits ?? []).map((recorded) => recorded.movement),
    accounts: [checking, migdal, ibi],
    sourceAccountId: "checking",
    updates: STATE.updates,
    positions: STATE.positions,
    ledger: { saving: ILS(31_500), completeness: "complete" },
    ...overrides,
  };
}

describe("החודש", () => {
  it("keeps a row with an empty amount for a plan without a monthly amount, counting it as nothing", () => {
    const adHoc = buildSavingsPlan("adhoc", { name: "חופשה", target: ILS(20_000), startMonth: calendarMonth(2026, 12), accountId: "migdal" });
    const month = readTheMonth(input({ plans: [car, adHoc] }));
    expect(month.rows.map((r) => [r.plan.id, r.defaultAmount])).toEqual([
      ["car", ILS(20_000)],
      ["adhoc", null],
    ]);
    expect(month.planned).toEqual(ILS(20_000));
    expect(month.leftInSource).toEqual(ILS(22_000));
  });

  it("lists one row per active plan, prefilled with its monthly amount", () => {
    const month = readTheMonth(input());
    expect(month.rows.map((r) => [r.plan.id, r.brokerage, r.defaultAmount])).toEqual([
      ["car", false, ILS(20_000)],
      ["emergency", false, ILS(2_000)],
      ["investing", true, ILS(10_000)],
    ]);
    expect(month.rows[2]?.positions.map((field) => [field.position.id, field.balance])).toEqual([
      ["acwi", ILS(50_000)],
      ["ftse", ILS(30_000)],
    ]);
  });

  it("opens on the עו\"ש step, and knows whether it was updated this month", () => {
    expect(readTheMonth(input()).source).toMatchObject({ updatedThisMonth: true, balance: { amount: ILS(42_000), on: TODAY } });
    const stale = readTheMonth(input({ updates: STATE.updates.filter((u) => u.on !== TODAY) }));
    expect(stale.source).toMatchObject({ updatedThisMonth: false, balance: { amount: ILS(40_000) } });
    expect(readTheMonth(input({ sourceAccountId: null })).source).toBeNull();
  });

  it("reads נחסך לפי המאזן, מתוכנן and נשאר בעו\"ש before any Deposit", () => {
    const month = readTheMonth(input());
    expect(month.saving).toEqual({ kind: "complete", amount: ILS(31_500) });
    expect(month.planned).toEqual(ILS(32_000));
    expect(month.deposited).toEqual(ILS(0));
    expect(month.leftInSource).toEqual(ILS(42_000 - 32_000));
  });

  it("says the מאזן is not full rather than printing a half month's Saving", () => {
    expect(readTheMonth(input({ ledger: { saving: ILS(90_000), completeness: "partial" } })).saving).toEqual({
      kind: "incomplete",
      completeness: "partial",
    });
    expect(readTheMonth(input({ ledger: { saving: ILS(0), completeness: "empty" } })).saving.kind).toBe("incomplete");
  });

  it("after a Deposit of a different amount, counts the row as done and the עו\"ש as already lowered", () => {
    const outcome = deposit({ id: "d", plan: car, account: migdal, source: checking, on: TODAY, amount: ILS(15_000) }, STATE);
    const after = afterDeposit(STATE, outcome);
    const month = readTheMonth(input({ deposits: [outcome.deposit], updates: after.updates, positions: after.positions }));
    expect(month.rows[0]?.deposits).toEqual([outcome.deposit]);
    expect(month.deposited).toEqual(ILS(15_000));
    // 27,000 in the עו"ש now, less the 12,000 still to go out.
    expect(month.leftInSource).toEqual(ILS(15_000));
  });

  it("hints last month's amount per Position", () => {
    const november: BalanceState = { ...STATE, updates: [...STATE.updates, row("checking", day(11, 5), ILS(60_000))] };
    const outcome = deposit(
      { id: "n", plan: investing, account: ibi, source: checking, on: day(11, 5), intoPositions: [{ position: acwi, amount: ILS(6_000) }] },
      november,
    );
    const month = readTheMonth(input({ deposits: [outcome.deposit] }));
    expect(month.rows[2]?.positions.map((field) => field.lastMonth)).toEqual([ILS(6_000), null]);
    expect(month.rows[2]?.deposits).toEqual([]);
  });
});

describe("splitting a money-market total into its funds", () => {
  // The existing flow on מיפוי: close the total today, add one Account per fund
  // today with its balance. Restatement drops an Account on the day it closes.
  const total = buildMapAccount("total", { name: 'קרנות כספיות סה"כ', currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED });
  const updates = [row("total", day(10, 1), ILS(150_000)), row("total", day(11, 1), ILS(180_000)), row("checking", day(11, 1), ILS(40_000))];

  function totalOn(accounts: readonly ReturnType<typeof account>[], rows: readonly BalanceUpdate[], on: CalendarDate) {
    const sources: RestatementSources = {
      accounts,
      updates: rows,
      positions: { positions: [], updates: [] },
      projects: [],
      totalCosts: new Map(),
      valuations: [],
      rsu: { grants: [], vests: [], sales: [] },
      rsuAccountId: null,
      rates: [],
    };
    return snapshotTotal(restateOn(sources, on), restatedAccounts(sources, on), "ILS");
  }

  it("keeps the household total on the split date and the total's past balances", () => {
    const before = totalOn([checking, total], updates, TODAY);
    const funds = [account("f1", "מגדל", "liquid", TODAY), account("f2", "הראל", "liquid", TODAY)];
    const after = totalOn(
      [checking, { ...total, closedOn: TODAY }, ...funds],
      [...updates, row("f1", TODAY, ILS(100_000)), row("f2", TODAY, ILS(80_000))],
      TODAY,
    );
    expect(after).toEqual(before);
    // November still reads the total as it was.
    expect(totalOn([checking, { ...total, closedOn: TODAY }, ...funds], updates, day(11, 15))).toEqual(ILS(220_000));
  });
});

describe("החודש and the plan's lifecycle", () => {
  const earlier = (id: string, month: number, shekels: number, accountId = "migdal") => ({
    id,
    planId: "car",
    kind: "deposit" as const,
    accountId,
    on: day(month, 10),
    amount: ILS(shekels),
  });

  it("leaves out a plan that reached its target, from the rows and from מתוכנן", () => {
    const month = readTheMonth(input({ movements: [earlier("1", 9, 60_000), earlier("2", 10, 60_000)] }));
    expect(month.rows.map((r) => r.plan.id)).toEqual(["emergency", "investing"]);
    expect(month.planned).toEqual(ILS(12_000));
  });

  it("keeps the row of a plan this month's Deposit finished, so it can be undone", () => {
    const outcome = deposit({ id: "d", plan: car, account: migdal, source: checking, on: TODAY, amount: ILS(20_000) }, STATE);
    const after = afterDeposit(STATE, outcome);
    const month = readTheMonth(
      input({
        deposits: [outcome.deposit],
        movements: [earlier("1", 9, 50_000), earlier("2", 10, 50_000), outcome.deposit.movement],
        updates: after.updates,
        positions: after.positions,
      }),
    );
    expect(month.rows[0]).toMatchObject({ status: "completed", deposits: [outcome.deposit] });
    expect(month.planned).toEqual(ILS(32_000));
    expect(month.leftInSource).toEqual(ILS(22_000 - 12_000));
  });

  it("offers a plan's funds, defaulting to the one last used", () => {
    const harel = account("harel", "הראל");
    const spread = buildSavingsPlan("car", {
      name: "רכב",
      monthly: ILS(20_000),
      target: ILS(120_000),
      months: 6,
      startMonth: calendarMonth(2026, 9),
      accountId: "migdal",
      accountIds: ["migdal", "harel"],
    });
    const month = readTheMonth(
      input({ plans: [spread], accounts: [checking, migdal, harel, ibi], movements: [earlier("1", 10, 20_000, "harel")] }),
    );
    expect(month.rows[0]?.account?.id).toBe("harel");
    expect(month.rows[0]?.funds.map((fund) => fund.id)).toEqual(["migdal", "harel"]);
    expect(readTheMonth(input()).rows[0]?.funds).toEqual([]);
  });
});

describe("החודש after a plan was withdrawn this month", () => {
  it("keeps its Deposit on the row and in מתוכנן, and asks nothing more of it", () => {
    const outcome = deposit({ id: "d", plan: car, account: migdal, source: checking, on: TODAY, amount: ILS(20_000) }, STATE);
    const after = afterDeposit(STATE, outcome);
    const withdrawn = { ...car, archivedOn: TODAY };
    const month = readTheMonth(
      input({
        plans: [withdrawn, emergency, investing],
        deposits: [outcome.deposit],
        movements: [
          outcome.deposit.movement,
          { id: "w", planId: "car", kind: "withdrawal", accountId: "migdal", on: TODAY, amount: ILS(-20_000) },
        ],
        updates: after.updates,
        positions: after.positions,
      }),
    );
    expect(month.rows[0]).toMatchObject({ status: "archived", deposits: [outcome.deposit] });
    expect(month.planned).toEqual(ILS(32_000));
    expect(month.deposited).toEqual(ILS(20_000));
    expect(month.leftInSource).toEqual(ILS(22_000 - 12_000));
  });

  it("leaves out a plan withdrawn with no Deposit this month", () => {
    const month = readTheMonth(input({ plans: [{ ...car, archivedOn: day(12, 1) }, emergency] }));
    expect(month.rows.map((r) => r.plan.id)).toEqual(["emergency"]);
    expect(month.planned).toEqual(ILS(2_000));
  });
});
