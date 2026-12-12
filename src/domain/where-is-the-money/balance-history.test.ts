import { describe, expect, it } from "vitest";

import { money } from "@/domain/money/money";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";

import { type MapAccount, buildMapAccount } from "./account";
import {
  type BalanceUpdate,
  BalanceUpdateRefusedError,
  STALE_AFTER_DAYS,
  type StandingContribution,
  agoLabel,
  balanceOn,
  contributionsBetween,
  daysBetween,
  firstBalanceWithin,
  recordBalance,
  recordStandingContribution,
  stalenessOf,
  standingContributionOn,
} from "./balance-history";
import {
  type MapPosition,
  type PositionUpdate,
  PositionUpdateRefusedError,
  buildMapPosition,
  positionsOf,
  recordPositionBalance,
} from "./position";

const pension: MapAccount = buildMapAccount("pension-eden", {
  name: "פנסיה — מגדל",
  currency: "ILS",
  bucket: "pension",
  assetClass: "capital_market",
  holderId: "eden",
  openedOn: calendarDate(2026, 1, 1),
});

const update = (on: CalendarDate, shekels: number, accountId = pension.id): BalanceUpdate => ({
  accountId,
  on,
  amount: money(shekels * 100, "ILS"),
  contribution: null,
});

const HISTORY: readonly BalanceUpdate[] = [
  update(calendarDate(2026, 1, 31), 450_000),
  update(calendarDate(2026, 4, 30), 470_000),
  update(calendarDate(2026, 7, 31), 519_088),
  // Another account's figure, on a later date, must never leak in.
  update(calendarDate(2026, 8, 15), 1, "someone-else"),
];

describe("the balance on a date", () => {
  it("is the latest update on or before it", () => {
    expect(balanceOn(pension, HISTORY, calendarDate(2026, 4, 30))).toEqual({
      amount: money(470_000_00, "ILS"),
      on: calendarDate(2026, 4, 30),
    });
    // Between two updates the earlier one stands; nothing is interpolated.
    expect(balanceOn(pension, HISTORY, calendarDate(2026, 6, 15))?.amount).toEqual(money(470_000_00, "ILS"));
    // Past the last update the last one stands; nothing is extrapolated.
    expect(balanceOn(pension, HISTORY, calendarDate(2026, 12, 4))).toEqual({
      amount: money(519_088_00, "ILS"),
      on: calendarDate(2026, 7, 31),
    });
  });

  it("is nothing — not zero — before anything was stated", () => {
    expect(balanceOn(pension, HISTORY, calendarDate(2026, 1, 30))).toBeNull();
    expect(balanceOn(pension, [], calendarDate(2026, 12, 4))).toBeNull();
  });

  it("does not depend on the order the updates arrive in", () => {
    const shuffled = [...HISTORY].reverse();
    expect(balanceOn(pension, shuffled, calendarDate(2026, 5, 1))?.amount).toEqual(money(470_000_00, "ILS"));
  });

  it("does not exist after the Account closed, and stands up to the day it closed", () => {
    const closed = { ...pension, closedOn: calendarDate(2026, 8, 31) };
    expect(balanceOn(closed, HISTORY, calendarDate(2026, 8, 31))?.amount).toEqual(money(519_088_00, "ILS"));
    expect(balanceOn(closed, HISTORY, calendarDate(2026, 9, 1))).toBeNull();
    // The history before the close is untouched.
    expect(balanceOn(closed, HISTORY, calendarDate(2026, 2, 1))?.amount).toEqual(money(450_000_00, "ILS"));
  });
});

describe("recording a balance", () => {
  const today = calendarDate(2026, 12, 4);

  it("dates a typed figure with the day it was typed", () => {
    expect(recordBalance(pension, today, money(530_000_00, "ILS"))).toEqual({
      accountId: pension.id,
      on: today,
      amount: money(530_000_00, "ILS"),
      contribution: null,
    });
  });

  it("refuses a figure in another currency, on a closed Account, or before it opened", () => {
    expect(() => recordBalance(pension, today, money(1, "USD"))).toThrow(BalanceUpdateRefusedError);
    expect(() => recordBalance({ ...pension, closedOn: today }, today, money(1, "ILS"))).toThrow(
      BalanceUpdateRefusedError,
    );
    expect(() => recordBalance(pension, calendarDate(2025, 12, 31), money(1, "ILS"))).toThrow(
      BalanceUpdateRefusedError,
    );
  });

  it("accepts a negative Contribution — money taken out — and refuses one in another currency", () => {
    expect(recordBalance(pension, today, money(10, "ILS"), money(-1, "ILS")).contribution).toEqual(
      money(-1, "ILS"),
    );
    expect(() => recordBalance(pension, today, money(10, "ILS"), money(1, "USD"))).toThrow(
      BalanceUpdateRefusedError,
    );
  });
});

describe("staleness", () => {
  const statedOn = calendarDate(2026, 7, 31);

  it("is reached at 90 days, not a day before", () => {
    expect(STALE_AFTER_DAYS).toBe(90);
    expect(stalenessOf(statedOn, calendarDate(2026, 10, 28))).toEqual({ days: 89, stale: false });
    expect(stalenessOf(statedOn, calendarDate(2026, 10, 29))).toEqual({ days: 90, stale: true });
  });

  it("counts calendar days across month and year ends", () => {
    expect(daysBetween(calendarDate(2026, 12, 31), calendarDate(2027, 1, 1))).toBe(1);
    expect(daysBetween(calendarDate(2028, 2, 28), calendarDate(2028, 3, 1))).toBe(2);
    expect(stalenessOf(statedOn, statedOn)).toEqual({ days: 0, stale: false });
  });

  it("says how long ago in words", () => {
    expect(agoLabel(0)).toBe("היום");
    expect(agoLabel(1)).toBe("אתמול");
    expect(agoLabel(2)).toBe("לפני יומיים");
    expect(agoLabel(12)).toBe("לפני 12 ימים");
    expect(agoLabel(45)).toBe("לפני חודש");
    expect(agoLabel(64)).toBe("לפני חודשיים");
    expect(agoLabel(126)).toBe("לפני 4 חודשים");
    expect(agoLabel(400)).toBe("לפני שנה");
    expect(agoLabel(1100)).toBe("לפני 3 שנים");
  });
});

describe("an Account with Positions", () => {
  const psagot: MapAccount = buildMapAccount("psagot", {
    name: "פסגות",
    currency: "ILS",
    bucket: "investments",
    assetClass: "capital_market",
    holderId: "yuval",
    openedOn: calendarDate(2026, 1, 1),
  });
  const acwi = buildMapPosition("acwi", { accountId: psagot.id, name: "ACWI", securityId: "1159235" });
  const ftse = buildMapPosition("ftse", { accountId: psagot.id, name: "FTSE", securityId: "1209220" });
  const cash = buildMapPosition("cash", { accountId: psagot.id, name: "מזומן" });
  const positions: readonly MapPosition[] = [acwi, ftse, cash];

  const amount = (positionId: string, on: CalendarDate, shekels: number): PositionUpdate => ({
    positionId,
    on,
    amount: money(shekels * 100, "ILS"),
  });
  const updates: readonly PositionUpdate[] = [
    amount("acwi", calendarDate(2026, 3, 1), 200_000),
    amount("ftse", calendarDate(2026, 3, 1), 80_000),
    amount("acwi", calendarDate(2026, 9, 1), 230_000),
    amount("cash", calendarDate(2026, 9, 10), 4_321.5),
    // Another Account's Position must never leak in.
    amount("elsewhere", calendarDate(2026, 9, 1), 1),
  ];
  // What was typed for the Account itself before it had Positions.
  const typed: readonly BalanceUpdate[] = [update(calendarDate(2026, 1, 15), 250_000, psagot.id)];

  it("reads as the sum of its Positions' latest amounts, cash included", () => {
    const reading = balanceOn(psagot, typed, calendarDate(2026, 12, 4), { positions, updates });
    expect(reading?.amount).toEqual(money((230_000 + 80_000 + 4_321.5) * 100, "ILS"));
    // Dated by its oldest part, so a Position nobody updated still greys the line.
    expect(reading?.on).toEqual(calendarDate(2026, 3, 1));
  });

  it("sums each Position as it stood on a past date", () => {
    const reading = balanceOn(psagot, typed, calendarDate(2026, 6, 30), { positions, updates });
    expect(reading?.amount).toEqual(money((200_000 + 80_000) * 100, "ILS"));
  });

  it("still reads its own typed balance from before any Position had an amount", () => {
    const reading = balanceOn(psagot, typed, calendarDate(2026, 2, 1), { positions, updates });
    expect(reading).toEqual({ amount: money(250_000_00, "ILS"), on: calendarDate(2026, 1, 15) });
  });

  it("drops a removed Position from the day it was removed, and keeps it before", () => {
    const removed = [acwi, { ...ftse, closedOn: calendarDate(2026, 10, 1) }, cash];
    expect(balanceOn(psagot, typed, calendarDate(2026, 10, 1), { positions: removed, updates })?.amount).toEqual(
      money((230_000 + 4_321.5) * 100, "ILS"),
    );
    expect(balanceOn(psagot, typed, calendarDate(2026, 9, 30), { positions: removed, updates })?.amount).toEqual(
      money((230_000 + 80_000 + 4_321.5) * 100, "ILS"),
    );
    expect(positionsOf(removed, psagot.id).map((position) => position.name)).toEqual(["ACWI", "מזומן"]);
  });

  it("does not fall back to its pre-Positions figure once every Position is removed", () => {
    const removedOn = calendarDate(2026, 11, 1);
    const allRemoved = positions.map((position) => ({ ...position, closedOn: removedOn }));
    expect(balanceOn(psagot, typed, calendarDate(2026, 11, 2), { positions: allRemoved, updates })).toBeNull();
    // A balance typed again after the removal reads.
    const retyped = [...typed, update(calendarDate(2026, 11, 1), 9_000, psagot.id)];
    expect(balanceOn(psagot, retyped, calendarDate(2026, 11, 2), { positions: allRemoved, updates })?.amount).toEqual(
      money(9_000_00, "ILS"),
    );
  });

  it("refuses a balance of its own: it is updated through its Positions", () => {
    const today = calendarDate(2026, 12, 4);
    expect(() => recordBalance(psagot, today, money(1, "ILS"), null, positions)).toThrow(BalanceUpdateRefusedError);
    // Once every Position is removed it takes a balance again.
    const allRemoved = positions.map((position) => ({ ...position, closedOn: today }));
    expect(recordBalance(psagot, today, money(1, "ILS"), null, allRemoved).amount).toEqual(money(1, "ILS"));
  });

  it("records a Position's amount in the Account's currency, and refuses one it cannot hold", () => {
    const today = calendarDate(2026, 12, 4);
    expect(recordPositionBalance(psagot, acwi, today, money(240_000_00, "ILS"))).toEqual({
      positionId: "acwi",
      on: today,
      amount: money(240_000_00, "ILS"),
    });
    expect(() => recordPositionBalance(psagot, acwi, today, money(1, "USD"))).toThrow(PositionUpdateRefusedError);
    expect(() => recordPositionBalance(psagot, { ...acwi, closedOn: today }, today, money(1, "ILS"))).toThrow(
      PositionUpdateRefusedError,
    );
    expect(() => recordPositionBalance(pension, acwi, today, money(1, "ILS"))).toThrow(PositionUpdateRefusedError);
  });
});

describe("Contributions over a range", () => {
  const ILS = (shekels: number) => money(shekels * 100, "ILS");
  // 2,500₪ a month from 10 January; a raise to 2,800₪ from 10 April.
  const standing: readonly StandingContribution[] = [
    recordStandingContribution(pension, calendarDate(2026, 1, 10), ILS(2_500)),
    recordStandingContribution(pension, calendarDate(2026, 4, 10), ILS(2_800)),
  ];
  const none: readonly BalanceUpdate[] = [];

  it("counts each standing deposit that fell in the range, cut at both ends", () => {
    // 10 Feb, 10 Mar: two deposits. 10 Jan is before the range, 10 Apr after it.
    expect(contributionsBetween(pension, none, standing, calendarDate(2026, 1, 10), calendarDate(2026, 4, 9))).toEqual(
      ILS(5_000),
    );
    // The range ends on a deposit day: it counts. It starts on one: that one is
    // already inside the opening balance, so it does not.
    expect(contributionsBetween(pension, none, standing, calendarDate(2026, 2, 10), calendarDate(2026, 3, 10))).toEqual(
      ILS(2_500),
    );
    // A range that only clips a month, missing its deposit day, counts nothing for it.
    expect(contributionsBetween(pension, none, standing, calendarDate(2026, 2, 11), calendarDate(2026, 3, 9))).toEqual(
      ILS(0),
    );
  });

  it("reads the old amount before a change and the new one from it", () => {
    // 10 Feb, 10 Mar at 2,500; 10 Apr, 10 May, 10 Jun at 2,800.
    expect(contributionsBetween(pension, none, standing, calendarDate(2026, 1, 31), calendarDate(2026, 6, 30))).toEqual(
      ILS(2 * 2_500 + 3 * 2_800),
    );
    expect(standingContributionOn(pension, standing, calendarDate(2026, 4, 9))?.monthly).toEqual(ILS(2_500));
    expect(standingContributionOn(pension, standing, calendarDate(2026, 4, 10))?.monthly).toEqual(ILS(2_800));
    expect(standingContributionOn(pension, standing, calendarDate(2025, 12, 31))).toBeNull();
  });

  it("keeps one deposit a month when the amount changes on another day of the month", () => {
    // Deposits fall on the 5th. A raise from the 20th of December changes the amount
    // from the next deposit — 5 January — and adds no second December deposit.
    const later = [
      recordStandingContribution(pension, calendarDate(2026, 6, 5), ILS(2_500)),
      recordStandingContribution(pension, calendarDate(2026, 12, 20), ILS(2_800)),
    ];
    expect(contributionsBetween(pension, none, later, calendarDate(2026, 11, 30), calendarDate(2026, 12, 31))).toEqual(
      ILS(2_500),
    );
    expect(contributionsBetween(pension, none, later, calendarDate(2026, 12, 31), calendarDate(2027, 1, 31))).toEqual(
      ILS(2_800),
    );
    // A change effective on an earlier day than the deposit day applies to that
    // month's deposit: from 1 December, the 5 December deposit is the new amount.
    const earlier = [
      recordStandingContribution(pension, calendarDate(2026, 6, 5), ILS(2_500)),
      recordStandingContribution(pension, calendarDate(2026, 12, 1), ILS(2_800)),
    ];
    expect(contributionsBetween(pension, none, earlier, calendarDate(2026, 10, 31), calendarDate(2026, 12, 31))).toEqual(
      ILS(2_500 + 2_800),
    );
  });

  it("stops at zero and starts again", () => {
    const paused = [
      recordStandingContribution(pension, calendarDate(2026, 1, 10), ILS(2_500)),
      recordStandingContribution(pension, calendarDate(2026, 3, 1), ILS(0)),
      recordStandingContribution(pension, calendarDate(2026, 5, 1), ILS(2_500)),
    ];
    // 10 Feb only; 10 Mar and 10 Apr are paused; 10 May counts.
    expect(contributionsBetween(pension, none, paused, calendarDate(2026, 1, 31), calendarDate(2026, 5, 31))).toEqual(
      ILS(5_000),
    );
  });

  it("falls on the month's last day when the month is shorter, and back on the 31st after", () => {
    const fund = buildMapAccount("fund", {
      name: "קרן השתלמות",
      currency: "ILS",
      bucket: "pension",
      assetClass: "capital_market",
      openedOn: calendarDate(2026, 1, 1),
    });
    const monthly = [recordStandingContribution(fund, calendarDate(2026, 1, 31), ILS(1_000))];
    // 28 Feb and 31 Mar both fall in (27 Feb, 31 Mar].
    expect(contributionsBetween(fund, none, monthly, calendarDate(2026, 2, 27), calendarDate(2026, 3, 31))).toEqual(
      ILS(2_000),
    );
  });

  it("adds Contributions noted beside updates in the range", () => {
    const noted: readonly BalanceUpdate[] = [
      { ...update(calendarDate(2026, 3, 1), 460_000), contribution: ILS(10_000) },
      { ...update(calendarDate(2026, 5, 1), 480_000), contribution: ILS(4_000) },
      // Another account's Contribution never counts.
      { ...update(calendarDate(2026, 3, 2), 1, "someone-else"), contribution: ILS(99) },
    ];
    expect(contributionsBetween(pension, noted, [], calendarDate(2026, 2, 1), calendarDate(2026, 4, 1))).toEqual(
      ILS(10_000),
    );
    expect(contributionsBetween(pension, noted, standing, calendarDate(2026, 2, 1), calendarDate(2026, 5, 1))).toEqual(
      ILS(10_000 + 4_000 + 2_500 + 2_500 + 2_800),
    );
  });

  it("stops when the Account closes", () => {
    const closed = { ...pension, closedOn: calendarDate(2026, 3, 15) };
    expect(contributionsBetween(closed, none, standing, calendarDate(2026, 1, 31), calendarDate(2026, 6, 30))).toEqual(
      ILS(5_000),
    );
  });

  it("is only a pension's or a קרן השתלמות's, in its currency, and never negative", () => {
    const bank = buildMapAccount("bank", {
      name: "עו\"ש",
      currency: "ILS",
      bucket: "liquid",
      assetClass: "cash",
      openedOn: calendarDate(2026, 1, 1),
    });
    expect(() => recordStandingContribution(bank, calendarDate(2026, 2, 1), ILS(100))).toThrow(
      BalanceUpdateRefusedError,
    );
    expect(() => recordStandingContribution(pension, calendarDate(2026, 2, 1), money(100, "USD"))).toThrow(
      BalanceUpdateRefusedError,
    );
    expect(() => recordStandingContribution(pension, calendarDate(2026, 2, 1), ILS(-1))).toThrow(
      BalanceUpdateRefusedError,
    );
    expect(() => recordStandingContribution(pension, calendarDate(2025, 12, 1), ILS(1))).toThrow(
      BalanceUpdateRefusedError,
    );
  });
});

describe("the first balance in a range", () => {
  it("is the earliest update after the range opens", () => {
    expect(firstBalanceWithin(pension, HISTORY, calendarDate(2026, 2, 1), calendarDate(2026, 12, 1))).toEqual({
      amount: money(470_000_00, "ILS"),
      on: calendarDate(2026, 4, 30),
    });
    expect(firstBalanceWithin(pension, HISTORY, calendarDate(2026, 8, 1), calendarDate(2026, 12, 1))).toBeNull();
  });
});
