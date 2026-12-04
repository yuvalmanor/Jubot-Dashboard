import { describe, expect, it } from "vitest";

import { money } from "@/domain/money/money";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";

import { type MapAccount, buildMapAccount } from "./account";
import {
  type BalanceUpdate,
  BalanceUpdateRefusedError,
  STALE_AFTER_DAYS,
  agoLabel,
  balanceOn,
  daysBetween,
  recordBalance,
  stalenessOf,
} from "./balance-history";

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

  it("refuses a negative Contribution or one in another currency", () => {
    expect(() => recordBalance(pension, today, money(10, "ILS"), money(-1, "ILS"))).toThrow(
      BalanceUpdateRefusedError,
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
