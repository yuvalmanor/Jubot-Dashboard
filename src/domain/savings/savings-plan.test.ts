import { describe, expect, it } from "vitest";

import { money } from "@/domain/money/money";
import { calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";

import {
  InvalidSavingsPlanError,
  type SavingsMovement,
  buildSavingsPlan,
  monthNumber,
  planCard,
  savedSoFar,
} from "./savings-plan";

const ILS = (shekels: number) => money(shekels * 100, "ILS");

const car = buildSavingsPlan("car", {
  name: "רכב",
  monthly: ILS(20_000),
  target: ILS(120_000),
  months: 6,
  startMonth: calendarMonth(2026, 9),
  accountId: "migdal",
});

const brokerage = buildSavingsPlan("brokerage", {
  name: "תיק השקעות",
  monthly: ILS(10_000),
  startMonth: calendarMonth(2026, 1),
  accountId: "ibi",
});

const deposit = (id: string, planId: string, month: number, shekels: number, year = 2026): SavingsMovement => ({
  id,
  planId,
  kind: "deposit",
  accountId: "migdal",
  on: calendarDate(year, month, 10),
  amount: ILS(shekels),
});

describe("a Savings Plan", () => {
  it("can be created with a target and months, or with neither", () => {
    expect(car).toMatchObject({ target: ILS(120_000), months: 6, accountIds: ["migdal"], defaultAccountId: "migdal" });
    expect(brokerage).toMatchObject({ target: null, months: null });
    const targetOnly = buildSavingsPlan("move", {
      name: "מעבר דירה",
      monthly: ILS(5_000),
      target: ILS(30_000),
      startMonth: calendarMonth(2026, 12),
      accountId: "harel",
    });
    expect(targetOnly.months).toBeNull();
    const monthsOnly = buildSavingsPlan("trip", {
      name: "טיול",
      monthly: ILS(2_000),
      months: 10,
      startMonth: calendarMonth(2026, 12),
      accountId: "harel",
    });
    expect(monthsOnly.target).toBeNull();
  });

  it("refuses a nameless plan, a non-positive amount, a dollar plan and a bad period", () => {
    const base = { name: "x", monthly: ILS(1), startMonth: calendarMonth(2026, 1), accountId: "a" };
    expect(() => buildSavingsPlan("p", { ...base, name: "  " })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, monthly: ILS(0) })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, monthly: money(100, "USD") })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, target: ILS(-5) })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, months: 0 })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, months: 2.5 })).toThrow(InvalidSavingsPlanError);
    expect(() => buildSavingsPlan("p", { ...base, accountId: "" })).toThrow(InvalidSavingsPlanError);
  });

  it("starts in the month it was created: that month is month 1", () => {
    expect(monthNumber(car, calendarDate(2026, 9, 1))).toBe(1);
    expect(monthNumber(car, calendarDate(2026, 12, 31))).toBe(4);
  });

  it("saves only what its own movements say", () => {
    const movements = [deposit("1", "car", 9, 20_000), deposit("2", "car", 10, 20_000), deposit("3", "other", 10, 7_000)];
    expect(savedSoFar(car, movements)).toEqual(ILS(40_000));
  });
});

describe("a plan's card", () => {
  it('with a target reads "X / Y · חודש n מתוך m" with a bar', () => {
    const movements = [
      deposit("1", "car", 9, 30_000),
      deposit("2", "car", 10, 20_000),
      deposit("3", "car", 11, 20_000),
      deposit("4", "car", 12, 20_000),
    ];
    expect(planCard(car, movements, calendarDate(2026, 12, 12))).toEqual({
      kind: "target",
      saved: ILS(90_000),
      target: ILS(120_000),
      progress: 0.75,
      month: 4,
      of: 6,
      status: "active",
      behind: null,
      split: [{ accountId: "migdal", amount: ILS(90_000) }],
      withdrawn: ILS(0),
    });
  });

  it("caps the bar at full", () => {
    const card = planCard(car, [deposit("1", "car", 9, 150_000)], calendarDate(2026, 9, 12));
    expect(card.kind === "target" && card.progress).toBe(1);
  });

  it('without a target reads "הופקדו X מאז …" with a cumulative line', () => {
    const movements = [
      { ...deposit("1", "brokerage", 1, 10_000), accountId: "ibi" },
      { ...deposit("2", "brokerage", 3, 8_000), accountId: "ibi" },
    ];
    const card = planCard(brokerage, movements, calendarDate(2026, 4, 2));
    expect(card).toEqual({
      kind: "open",
      saved: ILS(18_000),
      since: calendarMonth(2026, 1),
      month: 4,
      of: null,
      status: "active",
      behind: null,
      split: [{ accountId: "ibi", amount: ILS(18_000) }],
      withdrawn: ILS(0),
      series: [
        { month: calendarMonth(2026, 1), total: ILS(10_000) },
        { month: calendarMonth(2026, 2), total: ILS(10_000) },
        { month: calendarMonth(2026, 3), total: ILS(18_000) },
        { month: calendarMonth(2026, 4), total: ILS(18_000) },
      ],
    });
  });
});
