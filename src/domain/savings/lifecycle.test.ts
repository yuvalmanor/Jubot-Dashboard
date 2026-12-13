import { describe, expect, it } from "vitest";

import { money } from "@/domain/money/money";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";

import {
  InvalidSavingsPlanError,
  type MovementKind,
  type SavingsMovement,
  buildSavingsPlan,
  createSavingsPlan,
  depositAccountOf,
  editSavingsPlan,
  extendSavingsPlan,
  paceShortfall,
  planCard,
  planStatus,
  savedSoFar,
  splitByAccount,
} from "./savings-plan";

const ILS = (shekels: number) => money(shekels * 100, "ILS");
const day = (month: number, date: number, year = 2026): CalendarDate => calendarDate(year, month, date);

/** A car: 20,000 a month for six months, September to February, aiming at 120,000. */
const car = buildSavingsPlan("car", {
  name: "רכב",
  monthly: ILS(20_000),
  target: ILS(120_000),
  months: 6,
  startMonth: calendarMonth(2026, 9),
  accountId: "migdal",
  accountIds: ["migdal", "harel"],
});

/** Six months of 2,000, with nothing to aim at. */
const trip = buildSavingsPlan("trip", {
  name: "טיול",
  monthly: ILS(2_000),
  months: 6,
  startMonth: calendarMonth(2026, 9),
  accountId: "migdal",
});

let counter = 0;
const move = (
  planId: string,
  kind: MovementKind,
  on: CalendarDate,
  shekels: number,
  accountId = "migdal",
): SavingsMovement => ({ id: `m${++counter}`, planId, kind, accountId, on, amount: ILS(shekels) });

/** One Deposit a month into the car, from September, for `count` months. */
const monthlyDeposits = (count: number, shekels = 20_000) =>
  Array.from({ length: count }, (_, index) => move("car", "deposit", day(((8 + index) % 12) + 1, 10, index > 3 ? 2027 : 2026), shekels));

describe("a plan over several funds", () => {
  const movements = [
    move("car", "deposit", day(9, 10), 20_000, "migdal"),
    move("car", "deposit", day(10, 10), 20_000, "harel"),
    move("car", "deposit", day(11, 10), 30_000, "migdal"),
    move("other", "deposit", day(11, 10), 9_000, "migdal"),
  ];

  it("shows each fund's part, and saves their sum", () => {
    expect(splitByAccount(car, movements)).toEqual([
      { accountId: "migdal", amount: ILS(50_000) },
      { accountId: "harel", amount: ILS(20_000) },
    ]);
    expect(savedSoFar(car, movements)).toEqual(ILS(70_000));
  });

  it("deposits into the fund last used, or the default before any Deposit", () => {
    expect(depositAccountOf(car, [])).toBe("migdal");
    expect(depositAccountOf(car, movements.slice(0, 2))).toBe("harel");
    expect(depositAccountOf(car, movements)).toBe("migdal");
  });

  it("falls back to the default when the fund last used is no longer the plan's", () => {
    const onlyMigdal = editSavingsPlan(
      car,
      { name: "רכב", monthly: ILS(20_000), target: ILS(120_000), months: 6, accountIds: ["migdal"], defaultAccountId: "migdal" },
      [],
    );
    expect(depositAccountOf(onlyMigdal, [move("car", "deposit", day(10, 10), 20_000, "harel")])).toBe("migdal");
  });
});

describe("completion", () => {
  it("reads הושלם the moment the target is reached, before the last month", () => {
    const movements = monthlyDeposits(3, 40_000);
    expect(planStatus(car, movements, day(11, 20))).toBe("completed");
  });

  it("is still active in its last month, so that month's Deposit can be made", () => {
    expect(planStatus(car, monthlyDeposits(5), day(2, 3, 2027))).toBe("active");
  });

  it("with a target, ends short once its last month has passed", () => {
    const movements = monthlyDeposits(5);
    expect(planStatus(car, movements, day(3, 1, 2027))).toBe("ended_short");
    const card = planCard(car, movements, day(3, 1, 2027));
    expect(card).toMatchObject({ kind: "target", status: "ended_short", saved: ILS(100_000), target: ILS(120_000) });
  });

  it("without a target, completes once its last month has passed", () => {
    expect(planStatus(trip, [], day(2, 28, 2027))).toBe("active");
    expect(planStatus(trip, [], day(3, 1, 2027))).toBe("completed");
  });

  it("is archived once withdrawn, whatever it holds", () => {
    expect(planStatus({ ...car, archivedOn: day(12, 1) }, monthlyDeposits(6), day(12, 2))).toBe("archived");
  });

  it("never ends without a period or a target", () => {
    const brokerage = buildSavingsPlan("brokerage", {
      name: "תיק",
      monthly: ILS(10_000),
      startMonth: calendarMonth(2020, 1),
      accountId: "ibi",
    });
    expect(planStatus(brokerage, [], day(12, 13))).toBe("active");
  });
});

describe("the pace", () => {
  it("is not behind on the 1st of a month before its Deposit", () => {
    expect(paceShortfall(car, monthlyDeposits(3), day(12, 1))).toEqual(ILS(0));
  });

  it("shows a skipped month, and keeps showing it after the next month is paid", () => {
    const september = move("car", "deposit", day(9, 10), 20_000);
    expect(paceShortfall(car, [september], day(11, 2))).toEqual(ILS(20_000));
    const november = move("car", "deposit", day(11, 10), 20_000);
    expect(paceShortfall(car, [september, november], day(11, 12))).toEqual(ILS(20_000));
    expect(planCard(car, [september, november], day(11, 12)).behind).toEqual(ILS(20_000));
  });

  it("counts nothing for a month paid in full, and stops at the plan's last month", () => {
    expect(paceShortfall(car, monthlyDeposits(6), day(5, 1, 2027))).toEqual(ILS(0));
    expect(paceShortfall(car, monthlyDeposits(4), day(5, 1, 2027))).toEqual(ILS(40_000));
  });

  it("leaves the opening figure out of the pace", () => {
    const opened = move("trip", "opening", day(9, 1), 50_000);
    expect(paceShortfall(trip, [opened], day(11, 2))).toEqual(ILS(4_000));
  });

  it("has no pace without a period", () => {
    const open = buildSavingsPlan("open", { name: "חירום", monthly: ILS(2_000), startMonth: calendarMonth(2026, 1), accountId: "x" });
    expect(paceShortfall(open, [], day(12, 13))).toBeNull();
    expect(planCard(open, [], day(12, 13)).behind).toBeNull();
  });
});

describe("editing a plan", () => {
  const movements = monthlyDeposits(3);
  const edited = editSavingsPlan(
    car,
    { name: "רכב חדש", monthly: ILS(25_000), target: ILS(150_000), months: 8, accountIds: ["migdal", "harel"], defaultAccountId: "harel" },
    movements,
  );

  it("changes the plan and leaves every past movement as recorded", () => {
    expect(edited).toMatchObject({ name: "רכב חדש", monthly: ILS(25_000), target: ILS(150_000), months: 8, defaultAccountId: "harel" });
    expect(edited.startMonth).toEqual(car.startMonth);
    expect(savedSoFar(edited, movements)).toEqual(savedSoFar(car, movements));
    expect(splitByAccount(edited, movements)).toEqual(splitByAccount(car, movements));
  });

  it("refuses to drop a fund the plan still holds money in", () => {
    expect(() =>
      editSavingsPlan(
        car,
        { name: "רכב", monthly: ILS(20_000), target: null, months: null, accountIds: ["harel"], defaultAccountId: "harel" },
        movements,
      ),
    ).toThrow(InvalidSavingsPlanError);
  });

  it("refuses a withdrawn plan", () => {
    expect(() =>
      editSavingsPlan(
        { ...car, archivedOn: day(12, 1) },
        { name: "רכב", monthly: ILS(20_000), target: null, months: null, accountIds: ["migdal"], defaultAccountId: "migdal" },
        [],
      ),
    ).toThrow(InvalidSavingsPlanError);
  });

  it("extends a plan that ended short so it runs again from this month", () => {
    const ended = monthlyDeposits(5);
    const extended = extendSavingsPlan(car, 2, day(4, 5, 2027));
    expect(extended.months).toBe(9);
    expect(planStatus(extended, ended, day(4, 5, 2027))).toBe("active");
    expect(planStatus(extended, ended, day(6, 1, 2027))).toBe("ended_short");
  });
});

describe("an opening figure", () => {
  it("counts toward the plan from its first month and moves no balance", () => {
    const { plan, movements } = createSavingsPlan(
      "emergency",
      { name: "קרן חירום", monthly: ILS(2_000), startMonth: calendarMonth(2025, 1), accountId: "ayalon" },
      day(12, 13),
      [{ id: "open-1", accountId: "ayalon", amount: ILS(140_000) }],
    );
    expect(movements).toEqual([
      { id: "open-1", planId: "emergency", kind: "opening", accountId: "ayalon", on: day(1, 1, 2025), amount: ILS(140_000) },
    ]);
    const card = planCard(plan, movements, day(12, 13));
    expect(card).toMatchObject({ kind: "open", saved: ILS(140_000), since: calendarMonth(2025, 1) });
    expect(card.kind === "open" && card.series[0]?.total).toEqual(ILS(140_000));
  });

  it("lets only a plan without a target start in a month already past, and none in the future", () => {
    const definition = { name: "רכב", monthly: ILS(20_000), accountId: "migdal" };
    expect(() =>
      createSavingsPlan("x", { ...definition, target: ILS(120_000), startMonth: calendarMonth(2026, 6) }, day(12, 13)),
    ).toThrow(InvalidSavingsPlanError);
    expect(() => createSavingsPlan("x", { ...definition, startMonth: calendarMonth(2027, 1) }, day(12, 13))).toThrow(
      InvalidSavingsPlanError,
    );
    const target = createSavingsPlan(
      "x",
      { ...definition, target: ILS(120_000), startMonth: calendarMonth(2026, 12) },
      day(12, 13),
      [{ id: "o", accountId: "migdal", amount: ILS(60_000) }],
    );
    expect(planCard(target.plan, target.movements, day(12, 13))).toMatchObject({ saved: ILS(60_000), progress: 0.5 });
  });

  it("is given per fund, and each fund it names becomes one of the plan's", () => {
    // 30,000 already in מור; the rest is saved into איילון from now on.
    const { plan, movements } = createSavingsPlan(
      "car",
      { name: "רכב", monthly: ILS(5_000), target: ILS(100_000), months: 14, startMonth: calendarMonth(2026, 12), accountId: "ayalon" },
      day(12, 13),
      [{ id: "o-mor", accountId: "mor", amount: ILS(30_000) }],
    );
    expect(plan.accountIds).toEqual(["ayalon", "mor"]);
    expect(plan.defaultAccountId).toBe("ayalon");
    expect(movements.map((movement) => [movement.accountId, movement.amount])).toEqual([["mor", ILS(30_000)]]);
    expect(planCard(plan, movements, day(12, 13)).split).toEqual([{ accountId: "mor", amount: ILS(30_000) }]);
  });

  it("refuses the same fund twice, and leaves an empty row out", () => {
    const definition = { name: "רכב", startMonth: calendarMonth(2026, 12), accountId: "ayalon" };
    expect(() =>
      createSavingsPlan("x", definition, day(12, 13), [
        { id: "a", accountId: "mor", amount: ILS(1_000) },
        { id: "b", accountId: "mor", amount: ILS(2_000) },
      ]),
    ).toThrow(InvalidSavingsPlanError);
    const empty = createSavingsPlan("x", definition, day(12, 13), [{ id: "a", accountId: "mor", amount: ILS(0) }]);
    expect(empty.movements).toEqual([]);
    expect(empty.plan.accountIds).toEqual(["ayalon"]);
  });
});

describe("a plan without a monthly amount", () => {
  it("is whole from the start when what was already saved reaches its target", () => {
    // קרן חירום: 120,000 of 120,000, all of it already in איילון.
    const { plan, movements } = createSavingsPlan(
      "emergency",
      { name: "קרן חירום", target: ILS(120_000), startMonth: calendarMonth(2026, 12), accountId: "ayalon" },
      day(12, 13),
      [{ id: "o", accountId: "ayalon", amount: ILS(120_000) }],
    );
    expect(plan.monthly).toBeNull();
    expect(planStatus(plan, movements, day(12, 13))).toBe("completed");
    expect(paceShortfall(plan, movements, day(12, 13))).toBeNull();
  });

  it("is never behind, having no pace to keep", () => {
    const { plan } = createSavingsPlan(
      "trip",
      { name: "חופשה", target: ILS(20_000), months: 6, startMonth: calendarMonth(2026, 8), accountId: "ayalon" },
      day(8, 1),
    );
    expect(paceShortfall(plan, [], day(12, 13))).toBeNull();
    expect(planCard(plan, [], day(12, 13)).behind).toBeNull();
  });

  it("can be edited to one without a monthly amount, and back", () => {
    const { plan } = createSavingsPlan(
      "car",
      { name: "רכב", monthly: ILS(5_000), startMonth: calendarMonth(2026, 12), accountId: "ayalon" },
      day(12, 13),
    );
    const edit = { name: "רכב", target: null, months: null, accountIds: ["ayalon"], defaultAccountId: "ayalon" };
    const none = editSavingsPlan(plan, { ...edit, monthly: null }, []);
    expect(none.monthly).toBeNull();
    expect(editSavingsPlan(none, { ...edit, monthly: ILS(3_000) }, []).monthly).toEqual(ILS(3_000));
  });
});
