import { describe, expect, it } from "vitest";

import { add, exchangeRate, money } from "@/domain/money/money";
import { buildProject, buildProjectValuation } from "@/domain/projects/projects";
import { buildGrant, buildSale, buildVest, sharePriceFromMajorUnits, valueOf } from "@/domain/rsu/rsu-position";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";

import { type MapAccount, buildMapAccount } from "./account";
import { type BalanceUpdate, recordStandingContribution } from "./balance-history";
import { type StoredRate, rateOn } from "./rate-history";
import {
  type ReturnInput,
  ReturnRangeError,
  accountReturnInput,
  orderedRange,
  projectReturnInput,
  returnsBetween,
  rsuReturnInput,
} from "./returns";

const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");
const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");
const day = (month: number, date: number, year = 2026) => calendarDate(year, month, date);

const account = (id: string, overrides: Partial<Parameters<typeof buildMapAccount>[1]> = {}): MapAccount =>
  buildMapAccount(id, {
    name: id,
    currency: "ILS",
    bucket: "investments",
    assetClass: "capital_market",
    openedOn: day(1, 1),
    ...overrides,
  });

const typed = (accountId: string, on: CalendarDate, amount: ReturnType<typeof ILS>, contribution = null as ReturnType<typeof ILS> | null): BalanceUpdate => ({
  accountId,
  on,
  amount,
  contribution,
});

const AT_36 = exchangeRate("USD", "ILS", 3.6);
const AT_37 = exchangeRate("USD", "ILS", 3.7);

describe("a pension's return", () => {
  const pension = account("pension", { bucket: "pension", name: "פנסיה — מגדל" });
  const standing = [recordStandingContribution(pension, day(1, 10), ILS(2_500))];
  const updates = [typed("pension", day(1, 31), ILS(450_000)), typed("pension", day(4, 30), ILS(470_000))];

  it("is its growth less the standing deposits between its two stated figures", () => {
    const line = accountReturnInput(pension, { updates, standing }, day(1, 31), day(4, 30));
    const reading = returnsBetween({ lines: [line as ReturnInput], from: day(1, 31), to: day(4, 30), rateFrom: null, rateTo: null });
    const row = reading.rows[0];
    expect(row?.native.change).toEqual(ILS(20_000));
    // 10 Feb, 10 Mar and 10 Apr.
    expect(row?.native.contributions).toEqual(ILS(7_500));
    expect(row?.native.return).toEqual(ILS(12_500));
    expect(reading.total.return).toEqual(ILS(12_500));
  });

  it("counts the deposits between the figures stated, not between the dates picked", () => {
    // Read from 1 March: the balance then is still January's, so February's deposit
    // belongs to the change measured, and the return is the same.
    const line = accountReturnInput(pension, { updates, standing }, day(3, 1), day(6, 30));
    expect(line?.contributions).toEqual(ILS(7_500));
    // Read between two dates with no figure stated in between: nothing changed, and
    // no deposit is counted against a balance nobody re-stated.
    const quiet = accountReturnInput(pension, { updates, standing }, day(2, 1), day(4, 1));
    expect(quiet?.contributions).toEqual(ILS(0));
    expect(quiet?.opening).toEqual(quiet?.closing);
  });
});

describe("a dollar Account's return", () => {
  const broker = account("broker", { currency: "USD" });
  const updates = [
    typed("broker", day(1, 1), USD(10_000)),
    typed("broker", day(6, 30), USD(10_500), USD(200)),
  ];
  const line = accountReturnInput(broker, { updates, standing: [] }, day(1, 1), day(6, 30)) as ReturnInput;

  it("separates the rate's effect from the market's", () => {
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: AT_36, rateTo: AT_37 });
    const row = reading.rows[0];
    expect(row?.native).toEqual({ change: USD(500), contributions: USD(200), return: USD(300) });
    // 36,000₪ became 38,850₪. The dollar moving 3.6 → 3.7 made 1,000₪ of it, the
    // 200$ put in 740₪, and the market 1,110₪ — the 300$ return at today's rate.
    expect(row?.inShekels).toEqual({
      change: ILS(2_850),
      rateEffect: ILS(1_000),
      contributions: ILS(740),
      return: ILS(1_110),
    });
  });

  it("adds back to the change exactly", () => {
    const awkward = { ...line, opening: USD(12_345.67), closing: USD(13_001.01), contributions: USD(333.33) };
    const reading = returnsBetween({
      lines: [awkward],
      from: day(1, 1),
      to: day(6, 30),
      rateFrom: exchangeRate("USD", "ILS", 3.6123),
      rateTo: exchangeRate("USD", "ILS", 3.7089),
    });
    const figures = reading.rows[0]?.inShekels;
    expect(figures).not.toBeNull();
    if (figures === null || figures === undefined) return;
    expect(add(add(figures.rateEffect, figures.contributions), figures.return)).toEqual(figures.change);
  });

  it("is left out of the shekel figures, never read at another rate, when the earlier rate is missing", () => {
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: null, rateTo: AT_37 });
    expect(reading.rows[0]?.inShekels).toBeNull();
    expect(reading.unconverted.map((row) => row.line.id)).toEqual(["broker"]);
    expect(reading.total.change).toEqual(ILS(0));
    // Its own-currency figures still read.
    expect(reading.rows[0]?.native.return).toEqual(USD(300));
  });
});

describe("an Account opened between the two dates", () => {
  const savings = account("savings", { openedOn: day(3, 1), assetClass: "cash", bucket: "liquid" });
  const updates = [typed("savings", day(3, 1), ILS(50_000)), typed("savings", day(6, 30), ILS(52_000))];

  it("arrives as a Contribution, and only what it did since is return", () => {
    const line = accountReturnInput(savings, { updates, standing: [] }, day(1, 1), day(6, 30)) as ReturnInput;
    expect(line.opening).toBeNull();
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: null, rateTo: null });
    expect(reading.rows[0]?.native).toEqual({ change: ILS(52_000), contributions: ILS(50_000), return: ILS(2_000) });
  });

  it("arrives in dollars without needing the earlier date's rate", () => {
    const usd = account("usd-savings", { openedOn: day(3, 1), currency: "USD" });
    const line = accountReturnInput(
      usd,
      { updates: [typed("usd-savings", day(3, 1), USD(1_000)), typed("usd-savings", day(6, 30), USD(1_010))], standing: [] },
      day(1, 1),
      day(6, 30),
    ) as ReturnInput;
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: null, rateTo: AT_37 });
    expect(reading.rows[0]?.inShekels).toEqual({
      change: ILS(3_737),
      rateEffect: ILS(0),
      contributions: ILS(3_700),
      return: ILS(37),
    });
  });

  it("is absent when it has no figure in the range at all", () => {
    expect(accountReturnInput(savings, { updates, standing: [] }, day(1, 1), day(2, 1))).toBeNull();
  });
});

describe("an Account closed between the two dates", () => {
  it("is money leaving: its last figure is taken out, and what it did before is return", () => {
    const closed = { ...account("deposit", { assetClass: "cash" }), closedOn: day(4, 1) };
    const updates = [typed("deposit", day(1, 1), ILS(20_000)), typed("deposit", day(4, 1), ILS(21_000))];
    const line = accountReturnInput(closed, { updates, standing: [] }, day(1, 1), day(6, 30)) as ReturnInput;
    expect(line.closing).toBeNull();
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: null, rateTo: null });
    expect(reading.rows[0]?.native).toEqual({ change: ILS(-20_000), contributions: ILS(-21_000), return: ILS(1_000) });
  });
});

describe("RSU", () => {
  const grant = buildGrant("g", { personId: "eden", reference: "RSU-2024", grantedOn: day(9, 15, 2024), totalShares: 100 });
  const at = (dollars: number) => sharePriceFromMajorUnits(dollars, "USD");
  const v1 = buildVest("v1", { grantId: "g", vestedOn: day(9, 15, 2025), shares: 40, priceAtVest: at(200) }, grant);
  const v2 = buildVest("v2", { grantId: "g", vestedOn: day(3, 15), shares: 10, priceAtVest: at(260) }, grant);

  it("does not read a vest as return", () => {
    const line = rsuReturnInput({
      opening: valueOf(at(250), 40),
      closing: valueOf(at(260), 50),
      records: { vests: [v1, v2], sales: [] },
      price: at(260),
      from: day(1, 1),
      to: day(6, 30),
    });
    const reading = returnsBetween({ lines: [line], from: day(1, 1), to: day(6, 30), rateFrom: AT_36, rateTo: AT_37 });
    // $10,000 became $13,000. The vest brought $2,600 of it; the price, $400.
    expect(reading.rows[0]?.native).toEqual({ change: USD(3_000), contributions: USD(2_600), return: USD(400) });
  });

  it("reads a sale as money taken out", () => {
    const sale = buildSale("s1", { vestId: "v2", soldOn: day(5, 1), shares: 5, price: at(270) }, v2);
    const line = rsuReturnInput({
      opening: valueOf(at(250), 40),
      closing: valueOf(at(260), 45),
      records: { vests: [v1, v2], sales: [sale] },
      price: at(260),
      from: day(1, 1),
      to: day(6, 30),
    });
    expect(line.contributions).toEqual(USD(2_600 - 1_350));
  });
});

describe("a Project's return", () => {
  const cgm1 = buildProject("cgm1", { name: "CGM 1", currency: "USD", accountId: null, startedOn: day(3, 1, 2024) });
  const appraisal = buildProjectValuation(
    "a",
    { projectId: "cgm1", amount: USD(132_000), basis: "market", source: "שמאות", statedOn: day(6, 1) },
    cgm1,
  );

  it("is a Valuation's gap over the Total Cost, with nothing put in", () => {
    const line = projectReturnInput({ project: cgm1, totalCost: USD(98_000), valuations: [appraisal], from: day(1, 1), to: day(6, 30) });
    expect(line?.opening).toEqual(USD(98_000));
    expect(line?.closing).toEqual(USD(132_000));
    expect(line?.contributions).toEqual(USD(0));
  });

  it("arrives at its first figure when it started in the range", () => {
    const cgm2 = buildProject("cgm2", { name: "CGM 2", currency: "USD", accountId: null, startedOn: day(2, 1) });
    const line = projectReturnInput({ project: cgm2, totalCost: USD(110_000), valuations: [], from: day(1, 1), to: day(6, 30) });
    expect(line?.opening).toBeNull();
    expect(line?.contributions).toEqual(USD(110_000));
  });
});

describe("returns by Asset Class and in total", () => {
  it("sums every converted line, the dollar ones at their rate", () => {
    const lines: ReturnInput[] = [
      { id: "a", name: "a", bucket: "pension", assetClass: "capital_market", currency: "ILS", opening: ILS(100), closing: ILS(130), contributions: ILS(10) },
      { id: "b", name: "b", bucket: "investments", assetClass: "capital_market", currency: "USD", opening: USD(100), closing: USD(110), contributions: USD(0) },
      { id: "c", name: "c", bucket: "liquid", assetClass: "real_estate", currency: "ILS", opening: ILS(500), closing: ILS(505), contributions: ILS(0) },
    ];
    const reading = returnsBetween({ lines, from: day(1, 1), to: day(6, 30), rateFrom: AT_36, rateTo: AT_37 });
    expect(reading.byAssetClass.capital_market).toEqual({
      change: ILS(30 + 47),
      contributions: ILS(10),
      rateEffect: ILS(10),
      return: ILS(20 + 37),
    });
    expect(reading.byAssetClass.real_estate.return).toEqual(ILS(5));
    expect(reading.byAssetClass.cash.change).toEqual(ILS(0));
    expect(reading.total.return).toEqual(ILS(20 + 37 + 5));
    expect(reading.total.change).toEqual(ILS(30 + 47 + 5));
  });

  it("refuses a range that reads backwards, and orders one that was picked backwards", () => {
    expect(() => returnsBetween({ lines: [], from: day(6, 30), to: day(1, 1), rateFrom: null, rateTo: null })).toThrow(
      ReturnRangeError,
    );
    expect(orderedRange(day(6, 30), day(1, 1))).toEqual({ from: day(1, 1), to: day(6, 30) });
  });
});

describe("the rate on a date", () => {
  const rates: StoredRate[] = [
    { on: day(12, 4), rate: AT_36, official: true },
    // A placeholder, newer than Friday's שער יציג.
    { on: day(12, 5), rate: exchangeRate("USD", "ILS", 3.5), official: false },
    { on: day(12, 1), rate: exchangeRate("USD", "ILS", 3.55), official: true },
  ];

  it("is the latest Bank of Israel rate on or before it", () => {
    expect(rateOn(rates, day(12, 6))?.rate).toEqual(AT_36);
    expect(rateOn(rates, day(12, 3))?.rate.rate).toBe(3.55);
  });

  it("is another kind only where no Bank of Israel rate is stored by then", () => {
    expect(rateOn([{ on: day(12, 5), rate: AT_37, official: false }], day(12, 6))?.rate).toEqual(AT_37);
  });

  it("is missing before every stored rate, rather than a later one", () => {
    expect(rateOn(rates, day(11, 30))).toBeNull();
  });
});
