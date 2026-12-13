import { describe, expect, it } from "vitest";

import { money } from "@/domain/money/money";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";

import { EarmarkRefusedError, assignFree, earmarkOf, earmarksIn, fundBreakdown } from "./earmarks";
import { type MovementKind, type SavingsMovement, buildSavingsPlan, savedSoFar, splitByAccount } from "./savings-plan";

const ILS = (shekels: number) => money(shekels * 100, "ILS");
const day = (month: number, date: number): CalendarDate => calendarDate(2026, month, date);

const car = buildSavingsPlan("car", {
  name: "רכב",
  monthly: ILS(20_000),
  target: ILS(120_000),
  months: 6,
  startMonth: calendarMonth(2026, 9),
  accountId: "ayalon",
  accountIds: ["ayalon", "mor"],
});
const emergency = buildSavingsPlan("emergency", {
  name: "קרן חירום",
  monthly: ILS(2_000),
  startMonth: calendarMonth(2026, 9),
  accountId: "ayalon",
});

let counter = 0;
const move = (planId: string, kind: MovementKind, accountId: string, shekels: number, on = day(10, 10)): SavingsMovement => ({
  id: `m${++counter}`,
  planId,
  kind,
  accountId,
  on,
  amount: ILS(shekels),
});

/** איילון holds the car's 60,000 and the emergency fund's 120,000; מור holds 30,000 of the car. */
const MOVEMENTS = [
  move("emergency", "opening", "ayalon", 120_000, day(9, 1)),
  move("car", "deposit", "ayalon", 20_000, day(9, 10)),
  move("car", "deposit", "mor", 30_000, day(10, 10)),
  move("car", "deposit", "ayalon", 40_000, day(11, 10)),
];

describe("a fund's Earmarks", () => {
  it("are each plan's movements in that fund", () => {
    expect(earmarksIn("ayalon", MOVEMENTS)).toEqual([
      { owner: "plan", ownerId: "emergency", amount: ILS(120_000) },
      { owner: "plan", ownerId: "car", amount: ILS(60_000) },
    ]);
    expect(earmarksIn("mor", MOVEMENTS)).toEqual([{ owner: "plan", ownerId: "car", amount: ILS(30_000) }]);
    expect(earmarkOf("emergency", "mor", MOVEMENTS)).toBeNull();
  });

  it("show growth as פנוי, never spread across the Earmarks", () => {
    const breakdown = fundBreakdown(ILS(183_500), earmarksIn("ayalon", MOVEMENTS));
    expect(breakdown).toMatchObject({ earmarked: ILS(180_000), free: ILS(3_500), missing: ILS(0) });
    expect(breakdown.earmarks.map((earmark) => earmark.amount)).toEqual([ILS(120_000), ILS(60_000)]);
  });

  it("read חסר when the balance fell below them, with nothing פנוי", () => {
    expect(fundBreakdown(ILS(175_000), earmarksIn("ayalon", MOVEMENTS))).toMatchObject({
      free: ILS(0),
      missing: ILS(5_000),
    });
  });

  it("leave a fund nobody claims all פנוי", () => {
    expect(fundBreakdown(ILS(50_000), earmarksIn("meitav", MOVEMENTS))).toMatchObject({
      earmarked: ILS(0),
      free: ILS(50_000),
      missing: ILS(0),
    });
  });
});

describe("a plan's saved amount", () => {
  it("is the sum of its Earmarks across funds", () => {
    const parts = splitByAccount(car, MOVEMENTS);
    expect(parts).toEqual([
      { accountId: "ayalon", amount: ILS(60_000) },
      { accountId: "mor", amount: ILS(30_000) },
    ]);
    expect(savedSoFar(car, MOVEMENTS)).toEqual(ILS(90_000));
  });

  it("moves only with its own movements: growth, and another plan's assignment, leave it alone", () => {
    const before = savedSoFar(car, MOVEMENTS);
    const grown = fundBreakdown(ILS(190_000), earmarksIn("ayalon", MOVEMENTS));
    const toEmergency = assignFree({ id: "a1", plan: emergency, accountId: "ayalon", amount: ILS(4_000), on: day(12, 1) }, grown);
    expect(savedSoFar(car, [...MOVEMENTS, toEmergency])).toEqual(before);
    expect(savedSoFar(emergency, [...MOVEMENTS, toEmergency])).toEqual(ILS(124_000));
  });
});

describe("assigning פנוי", () => {
  const breakdown = fundBreakdown(ILS(190_000), earmarksIn("ayalon", MOVEMENTS));

  it("grows the plan's Earmark and leaves פנוי smaller by the same amount", () => {
    const assignment = assignFree({ id: "a1", plan: car, accountId: "ayalon", amount: ILS(10_000), on: day(12, 1) }, breakdown);
    expect(assignment).toEqual({ id: "a1", planId: "car", kind: "assignment", accountId: "ayalon", on: day(12, 1), amount: ILS(10_000) });
    const after = fundBreakdown(ILS(190_000), earmarksIn("ayalon", [...MOVEMENTS, assignment]));
    expect(after).toMatchObject({ free: ILS(0), missing: ILS(0) });
    expect(earmarkOf("car", "ayalon", [...MOVEMENTS, assignment])).toEqual(ILS(70_000));
  });

  it("refuses more than is פנוי", () => {
    expect(() =>
      assignFree({ id: "a1", plan: car, accountId: "ayalon", amount: ILS(10_001), on: day(12, 1) }, breakdown),
    ).toThrow(EarmarkRefusedError);
    const short = fundBreakdown(ILS(170_000), earmarksIn("ayalon", MOVEMENTS));
    expect(() => assignFree({ id: "a1", plan: car, accountId: "ayalon", amount: ILS(1), on: day(12, 1) }, short)).toThrow(
      EarmarkRefusedError,
    );
  });

  it("refuses a fund that is not one of the plan's, and a withdrawn plan", () => {
    const mor = fundBreakdown(ILS(40_000), earmarksIn("mor", MOVEMENTS));
    expect(() => assignFree({ id: "a1", plan: emergency, accountId: "mor", amount: ILS(1_000), on: day(12, 1) }, mor)).toThrow(
      EarmarkRefusedError,
    );
    expect(() =>
      assignFree({ id: "a1", plan: { ...car, archivedOn: day(11, 30) }, accountId: "ayalon", amount: ILS(1_000), on: day(12, 1) }, breakdown),
    ).toThrow(EarmarkRefusedError);
  });
});
