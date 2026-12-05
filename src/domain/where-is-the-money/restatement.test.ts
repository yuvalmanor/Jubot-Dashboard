import { describe, expect, it } from "vitest";

import { type Money, exchangeRate, money } from "@/domain/money/money";
import { buildProject, buildProjectValuation } from "@/domain/projects/projects";
import { buildGrant, buildSale, buildVest, sharePriceFromMajorUnits } from "@/domain/rsu/rsu-position";
import { findLine, snapshotReadings, snapshotTotal } from "@/domain/snapshot/snapshot";
import { type CalendarDate, calendarDate, dateKey } from "@/domain/time/calendar-date";

import { ASSET_CLASSES, BUCKETS, buildMapAccount, derivedCategory } from "./account";
import { type BalanceUpdate } from "./balance-history";
import { mapView } from "./map-view";
import { buildMapPosition } from "./position";
import { type StoredRate } from "./rate-history";
import {
  RSU_RESTATEMENT_ID,
  type RestatementSources,
  knownPriceOn,
  readingDates,
  restateOn,
  restatedAccounts,
  restatementHistory,
} from "./restatement";

const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");
const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");
const day = (month: number, date: number, year = 2026) => calendarDate(year, month, date);

const OPENED = day(1, 1);

const checking = buildMapAccount("checking", {
  name: 'עו"ש',
  currency: "ILS",
  bucket: "liquid",
  assetClass: "cash",
  holderId: "yuval",
  openedOn: OPENED,
});
const brokerage = buildMapAccount("brokerage", {
  name: "Schwab",
  currency: "USD",
  bucket: "investments",
  assetClass: "capital_market",
  openedOn: OPENED,
});

const update = (accountId: string, on: CalendarDate, amount: Money): BalanceUpdate => ({
  accountId,
  on,
  amount,
  contribution: null,
});

const rate = (on: CalendarDate, value: number): StoredRate => ({
  on,
  rate: exchangeRate("USD", "ILS", value),
  official: true,
});

const NO_RSU = { grants: [], vests: [], sales: [] } as const;

function sources(overrides: Partial<RestatementSources> = {}): RestatementSources {
  return {
    accounts: [checking, brokerage],
    updates: [],
    positions: { positions: [], updates: [] },
    projects: [],
    totalCosts: new Map(),
    valuations: [],
    rsu: NO_RSU,
    rsuAccountId: null,
    rates: [rate(day(3, 1), 3.5), rate(day(6, 1), 4)],
    ...overrides,
  };
}

describe("a restatement of a date", () => {
  it("reads each Account's latest balance on or before the date, at that date's rate", () => {
    // Typed in March, read in June: converted at June's rate, never March's.
    const from = sources({ updates: [update("brokerage", day(3, 10), USD(1_000)), update("checking", day(3, 10), ILS(5_000))] });
    const accounts = restatedAccounts(from, day(6, 15));

    const march = restateOn(from, day(3, 20));
    const june = restateOn(from, day(6, 15));

    expect(findLine(june, "brokerage")?.balance).toEqual(USD(1_000));
    expect(snapshotTotal(march, accounts, "ILS")).toEqual(ILS(5_000 + 3_500));
    expect(snapshotTotal(june, accounts, "ILS")).toEqual(ILS(5_000 + 4_000));
  });

  it("is named by its date", () => {
    const june = restateOn(sources(), day(6, 15));
    expect(june.id).toBe("2026-06-15");
    expect(june.takenOn).toEqual(day(6, 15));
  });

  it("says whether a figure was stated that day or carried from an earlier one", () => {
    const from = sources({ updates: [update("checking", day(3, 10), ILS(5_000))] });
    expect(findLine(restateOn(from, day(3, 10)), "checking")).toMatchObject({
      source: "entered",
      measuredOn: day(3, 10),
    });
    expect(findLine(restateOn(from, day(6, 15)), "checking")).toMatchObject({
      source: "carried",
      measuredOn: day(3, 10),
    });
  });

  it("holds no line — not zero — for an Account nobody had stated a figure for", () => {
    const from = sources({ updates: [update("checking", day(3, 10), ILS(5_000))] });
    const june = restateOn(from, day(6, 15));
    expect(findLine(june, "brokerage")).toBeUndefined();
    expect(snapshotReadings(june, restatedAccounts(from, day(6, 15)))).toHaveLength(1);
  });

  it("drops an Account from the day it closed, and keeps it on every earlier date", () => {
    const closed = buildMapAccount("checking", { ...checking, closedOn: day(5, 1) });
    const from = sources({ accounts: [closed], updates: [update("checking", day(3, 10), ILS(5_000))] });
    expect(findLine(restateOn(from, day(4, 30)), "checking")?.balance).toEqual(ILS(5_000));
    expect(findLine(restateOn(from, day(5, 1)), "checking")).toBeUndefined();
  });

  it("sums an Account's Positions into its balance", () => {
    const acwi = buildMapPosition("acwi", { accountId: "brokerage", name: "ACWI" });
    const cash = buildMapPosition("cash", { accountId: "brokerage", name: "מזומן" });
    const from = sources({
      positions: {
        positions: [acwi, cash],
        updates: [
          { positionId: "acwi", on: day(4, 1), amount: USD(900) },
          { positionId: "cash", on: day(4, 2), amount: USD(100) },
        ],
      },
    });
    expect(findLine(restateOn(from, day(6, 15)), "brokerage")?.balance).toEqual(USD(1_000));
  });

  it("carries no rate on a date before every stored rate", () => {
    expect(restateOn(sources(), day(2, 1)).rates).toEqual([]);
    expect(restateOn(sources(), day(6, 15)).rates).toEqual([exchangeRate("USD", "ILS", 4)]);
  });
});

describe("the Accounts a restatement is read with", () => {
  it("derive the old category for every Bucket and Asset Class pair", () => {
    const every = BUCKETS.flatMap((bucket) =>
      ASSET_CLASSES.map((assetClass) =>
        buildMapAccount(`${bucket}/${assetClass}`, { name: "x", currency: "ILS", bucket, assetClass, openedOn: OPENED }),
      ),
    );
    const restated = restatedAccounts(sources({ accounts: every }), day(6, 15));
    expect(restated.map((account) => `${account.id} → ${account.category}`)).toEqual(
      every.map((account) => `${account.id} → ${derivedCategory(account.bucket, account.assetClass)}`),
    );
    expect(restated.map((account) => account.category)).toEqual([
      "liquid",
      "liquid",
      "liquid",
      "investments",
      "investments",
      "property",
      "pension",
      "pension",
      "pension",
    ]);
  });

  it("carry the Account Holder as the old person", () => {
    const [restated] = restatedAccounts(sources({ accounts: [checking] }), day(6, 15));
    expect(restated?.personId).toBe("yuval");
  });
});

describe("Projects in a restatement", () => {
  const cgm1 = buildProject("cgm1", { name: "CGM 1", currency: "USD", accountId: "account-cgm1", startedOn: day(2, 1, 2024) });
  // The Account CGM 1 used to be carried in still exists; its line steps aside.
  const oldCgmAccount = buildMapAccount("account-cgm1", {
    name: "CGM 1 (old)",
    currency: "USD",
    bucket: "investments",
    assetClass: "real_estate",
    openedOn: OPENED,
  });
  const appraisal = buildProjectValuation(
    "appraisal",
    { projectId: "cgm1", amount: USD(132_000), basis: "market", source: "שמאות", statedOn: day(5, 1) },
    cgm1,
  );
  const from = sources({
    accounts: [checking, oldCgmAccount],
    updates: [update("account-cgm1", day(3, 1), USD(1)), update("checking", day(3, 1), ILS(1))],
    projects: [cgm1],
    totalCosts: new Map([["cgm1", USD(104_000)]]),
    valuations: [appraisal],
  });

  it("read the Total Cost before a Valuation and the Valuation after, under the Account they replaced", () => {
    expect(findLine(restateOn(from, day(4, 1)), "account-cgm1")?.balance).toEqual(USD(104_000));
    expect(findLine(restateOn(from, day(6, 1)), "account-cgm1")?.balance).toEqual(USD(132_000));
  });

  it("are counted once: the replaced Account's own typed figure is not read", () => {
    const accounts = restatedAccounts(from, day(6, 1));
    expect(accounts.filter((account) => account.id === "account-cgm1")).toHaveLength(1);
    expect(accounts.find((account) => account.id === "account-cgm1")?.name).toBe("CGM 1");
  });

  it("read at cost before a Valuation, and at the Valuation's basis after", () => {
    const basis = (on: CalendarDate) =>
      restatedAccounts(from, on).find((account) => account.id === "account-cgm1")?.valueBasis;
    expect(basis(day(4, 1))).toBe("cost");
    expect(basis(day(6, 1))).toBe("market");
  });
});

describe("Projects and RSU naming the same Account", () => {
  const shared = "account-shared";
  const one = buildProject("p1", { name: "CGM 1", currency: "USD", accountId: shared, startedOn: day(1, 1) });
  const two = buildProject("p2", { name: "CGM 2", currency: "USD", accountId: shared, startedOn: day(1, 1) });
  const grant = buildGrant("g", { personId: "eden", reference: "RSU", grantedOn: day(1, 1, 2022), totalShares: 10 });
  const vest = buildVest(
    "v",
    { grantId: "g", vestedOn: day(2, 1), shares: 10, priceAtVest: sharePriceFromMajorUnits(100, "USD") },
    grant,
  );

  it("each read under their own id, so nothing collides and nothing is lost", () => {
    const from = sources({
      projects: [one, two],
      totalCosts: new Map([
        ["p1", USD(100)],
        ["p2", USD(200)],
      ]),
      rsu: { grants: [grant], vests: [vest], sales: [] },
      rsuAccountId: shared,
    });
    const snapshot = restateOn(from, day(6, 1));
    expect(snapshot.lines.map((line) => line.accountId).sort()).toEqual([shared, "project:p1", "project:p2"]);
    expect(findLine(snapshot, shared)?.balance).toEqual(USD(1_000));
    const ids = restatedAccounts(from, day(6, 1)).map((account) => account.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("RSU in a restatement", () => {
  const grant = buildGrant("g", { personId: "eden", reference: "RSU-2022", grantedOn: day(9, 15, 2022), totalShares: 100 });
  const v1 = buildVest(
    "v1",
    { grantId: "g", vestedOn: day(3, 15), shares: 40, priceAtVest: sharePriceFromMajorUnits(180, "USD") },
    grant,
  );
  const v2 = buildVest(
    "v2",
    { grantId: "g", vestedOn: day(9, 15), shares: 20, priceAtVest: sharePriceFromMajorUnits(200, "USD") },
    grant,
  );
  const sale = buildSale(
    "s",
    { vestId: "v1", soldOn: day(10, 1), shares: 10, price: sharePriceFromMajorUnits(210, "USD") },
    v1,
  );
  const from = sources({ rsu: { grants: [grant], vests: [v1, v2], sales: [sale] }, rsuAccountId: "apple-rsu" });

  it("is the shares held on the date at the latest price recorded on or before it", () => {
    expect(findLine(restateOn(from, day(6, 1)), "apple-rsu")?.balance).toEqual(USD(40 * 180));
    expect(findLine(restateOn(from, day(9, 20)), "apple-rsu")?.balance).toEqual(USD(60 * 200));
    expect(findLine(restateOn(from, day(11, 1)), "apple-rsu")?.balance).toEqual(USD(50 * 210));
  });

  it("does not exist before the first vest", () => {
    expect(restateOn(from, day(3, 1)).lines).toEqual([]);
    expect(knownPriceOn(from.rsu, day(3, 1))).toBeNull();
  });

  it("reads under its own id when no Account was named for it", () => {
    const unnamed = { ...from, rsuAccountId: null };
    expect(findLine(restateOn(unnamed, day(6, 1)), RSU_RESTATEMENT_ID)).toBeDefined();
    expect(restatedAccounts(unnamed, day(6, 1)).map((account) => account.id)).toContain(RSU_RESTATEMENT_ID);
  });
});

describe("the history", () => {
  const from = sources({
    updates: [
      update("checking", day(3, 10), ILS(5_000)),
      update("brokerage", day(3, 10), USD(1_000)),
      update("checking", day(5, 2), ILS(6_000)),
    ],
    positions: {
      positions: [buildMapPosition("acwi", { accountId: "brokerage", name: "ACWI" })],
      updates: [{ positionId: "acwi", on: day(4, 1), amount: USD(1_100) }],
    },
  });

  it("is read on every day a figure was typed, and today, newest first", () => {
    expect(readingDates(from, day(6, 15)).map(dateKey)).toEqual(["2026-06-15", "2026-05-02", "2026-04-01", "2026-03-10"]);
  });

  it("begins with the first typed balance — no reading before it", () => {
    expect(readingDates(sources(), day(6, 15))).toEqual([]);
    expect(restatementHistory(sources(), day(6, 15))).toEqual([]);
  });

  it("reads today's total exactly as the page does", () => {
    const today = day(6, 15);
    const snapshot = restateOn(from, today);
    const page = mapView(
      [
        { id: "checking", name: 'עו"ש', bucket: "liquid", assetClass: "cash", amount: ILS(6_000) },
        { id: "brokerage", name: "Schwab", bucket: "investments", assetClass: "capital_market", amount: USD(1_100) },
      ],
      exchangeRate("USD", "ILS", 4),
    );
    expect(snapshotTotal(snapshot, restatedAccounts(from, today), "ILS")).toEqual(page.total);
  });
});
