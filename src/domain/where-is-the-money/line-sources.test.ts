import { describe, expect, it } from "vitest";

import { exchangeRate, money } from "@/domain/money/money";
import { buildProject, buildProjectValuation } from "@/domain/projects/projects";
import {
  buildGrant,
  buildVest,
  readPosition,
  sharePriceFromMajorUnits,
} from "@/domain/rsu/rsu-position";
import { calendarDate } from "@/domain/time/calendar-date";

import { buildMapAccount } from "./account";
import {
  InvalidTotalCostError,
  RSU_LINE_LABELS,
  accountsCarriedByLines,
  projectLine,
  requireTotalCost,
  rsuLines,
  typedAccounts,
  valuationSourceLabel,
} from "./line-sources";
import { type MapLine, mapView } from "./map-view";

const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");
const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");

const cgm1 = buildProject("cgm1", {
  name: "CGM 1",
  currency: "USD",
  accountId: "account-cgm1",
  startedOn: calendarDate(2024, 3, 1),
});

const reappraisal = buildProjectValuation(
  "appraisal-2026",
  {
    projectId: cgm1.id,
    amount: USD(132_000),
    basis: "market",
    source: "שמאות 2026",
    statedOn: calendarDate(2026, 6, 1),
  },
  cgm1,
);

describe("a Project's line", () => {
  it("is its Total Cost while nothing has been stated about it", () => {
    const reading = projectLine({
      project: cgm1,
      totalCost: USD(98_000),
      valuations: [reappraisal],
      on: calendarDate(2026, 5, 31),
    });
    expect(reading?.figure).toEqual({ kind: "total-cost" });
    expect(reading?.line).toEqual({
      id: "project:cgm1",
      name: "CGM 1",
      bucket: "investments",
      assetClass: "real_estate",
      amount: USD(98_000),
    });
  });

  it("is its latest Valuation once one is stated, with the source beside it", () => {
    const sponsor = buildProjectValuation(
      "sponsor-2025",
      { projectId: cgm1.id, amount: USD(120_000), basis: "estimate", source: "דוח הספונסר", statedOn: calendarDate(2025, 6, 1) },
      cgm1,
    );
    const reading = projectLine({
      project: cgm1,
      totalCost: USD(98_000),
      valuations: [sponsor, reappraisal],
      on: calendarDate(2026, 12, 4),
    });
    expect(reading?.line?.amount).toEqual(USD(132_000));
    expect(reading?.figure).toEqual({ kind: "valuation", valuation: reappraisal });
    expect(valuationSourceLabel(reappraisal)).toBe("שווי שוק · שמאות 2026");
    // Total Cost stays beside it.
    expect(reading?.totalCost).toEqual(USD(98_000));
  });

  it("has no figure — not zero — before a Total Cost is typed", () => {
    const reading = projectLine({ project: cgm1, totalCost: null, valuations: [], on: calendarDate(2026, 12, 4) });
    expect(reading?.line).toBeNull();
    expect(reading?.figure).toEqual({ kind: "none" });
  });

  it("does not exist before the Project started", () => {
    expect(projectLine({ project: cgm1, totalCost: USD(1), valuations: [], on: calendarDate(2024, 2, 29) })).toBeNull();
  });

  it("takes a Total Cost only in the Project's own currency, and never negative", () => {
    expect(requireTotalCost(cgm1, USD(98_000))).toEqual(USD(98_000));
    expect(() => requireTotalCost(cgm1, ILS(98_000))).toThrow(InvalidTotalCostError);
    expect(() => requireTotalCost(cgm1, USD(-1))).toThrow(InvalidTotalCostError);
  });
});

describe("the RSU lines", () => {
  // Granted twice: one grant past its 24 months by the reading date, one inside them.
  const oldGrant = buildGrant("g-2022", {
    personId: "eden",
    reference: "RSU-2022",
    grantedOn: calendarDate(2022, 9, 15),
    totalShares: 100,
  });
  const newGrant = buildGrant("g-2025", {
    personId: "eden",
    reference: "RSU-2025",
    grantedOn: calendarDate(2025, 9, 15),
    totalShares: 80,
  });
  const vestPrice = sharePriceFromMajorUnits(180, "USD");
  const vests = [
    buildVest("v1", { grantId: oldGrant.id, vestedOn: calendarDate(2023, 9, 15), shares: 40, priceAtVest: vestPrice }, oldGrant),
    buildVest("v2", { grantId: newGrant.id, vestedOn: calendarDate(2026, 3, 15), shares: 25, priceAtVest: vestPrice }, newGrant),
    // Not yet vested on the reading date: held out of both lines.
    buildVest("v3", { grantId: newGrant.id, vestedOn: calendarDate(2027, 3, 15), shares: 25, priceAtVest: vestPrice }, newGrant),
  ];
  const position = readPosition({ grants: [oldGrant, newGrant], vests, sales: [], asOf: calendarDate(2026, 12, 4) });
  const price = sharePriceFromMajorUnits("250.5", "USD");

  it("are the Qualified and Unqualified shares held, at the latest recorded price", () => {
    const lines = rsuLines(position, price);
    expect(lines.qualifiedShares).toBe(40);
    expect(lines.unqualifiedShares).toBe(25);
    expect(lines.qualified).toEqual({
      id: "rsu:qualified",
      name: RSU_LINE_LABELS.qualified,
      bucket: "investments",
      assetClass: "capital_market",
      amount: USD(40 * 250.5),
    });
    expect(lines.unqualified).toEqual({
      id: "rsu:unqualified",
      name: RSU_LINE_LABELS.unqualified,
      bucket: "investments",
      assetClass: "capital_market",
      amount: USD(25 * 250.5),
    });
    expect(RSU_LINE_LABELS).toEqual({ qualified: "RSU — עברו שנתיים", unqualified: "RSU — טרם עברו שנתיים" });
  });
});

describe("nothing counted twice", () => {
  const mercury = buildMapAccount("mercury-alpha", {
    name: "Mercury — CGM ALPHA",
    currency: "USD",
    bucket: "liquid",
    assetClass: "real_estate",
    openedOn: calendarDate(2024, 1, 1),
  });
  const cgm1Property = buildMapAccount("account-cgm1", {
    name: "CGM 1",
    currency: "USD",
    bucket: "investments",
    assetClass: "real_estate",
    openedOn: calendarDate(2024, 3, 1),
  });
  const rsuAccount = buildMapAccount("account-rsu", {
    name: "RSU אפל",
    currency: "USD",
    bucket: "investments",
    assetClass: "capital_market",
    openedOn: calendarDate(2022, 1, 1),
  });

  it("steps aside the Accounts a Project or the RSU position now carries", () => {
    const carried = accountsCarriedByLines({ projects: [cgm1], rsuAccountId: rsuAccount.id });
    expect(typedAccounts([mercury, cgm1Property, rsuAccount], carried)).toEqual([mercury]);
    expect(typedAccounts([mercury, cgm1Property], accountsCarriedByLines({ projects: [], rsuAccountId: null }))).toHaveLength(2);
  });

  it("counts a Project at its Total Cost, and the Legs' surplus only in Mercury", () => {
    // CGM 1's Legs brought $104,000; $98,000 went into the property, and the rest
    // sits in the Company's Mercury account, typed there.
    const project = projectLine({ project: cgm1, totalCost: USD(98_000), valuations: [], on: calendarDate(2026, 12, 4) });
    const lines: MapLine[] = [
      { id: mercury.id, name: mercury.name, bucket: mercury.bucket, assetClass: mercury.assetClass, amount: USD(6_000) },
      project?.line as MapLine,
    ];
    const reading = mapView(lines, exchangeRate("USD", "ILS", 3.5));
    expect(reading.byCurrency.USD.native).toEqual(USD(104_000));
    expect(reading.total).toEqual(ILS(104_000 * 3.5));
  });
});
