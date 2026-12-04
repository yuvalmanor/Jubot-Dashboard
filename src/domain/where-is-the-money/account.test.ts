import { describe, expect, it } from "vitest";

import { calendarDate } from "@/domain/time/calendar-date";

import {
  ASSET_CLASSES,
  BUCKETS,
  InvalidMapAccountError,
  buildMapAccount,
  derivedCategory,
  isListed,
} from "./account";

const OPENED = calendarDate(2026, 12, 4);

describe("Accounts on מיפוי", () => {
  it("keep Bucket and Asset Class apart: Mercury is נזילות and נדל\"ן", () => {
    const mercury = buildMapAccount("m", {
      name: "  Mercury —   CGM ALPHA ",
      currency: "USD",
      bucket: "liquid",
      assetClass: "real_estate",
      openedOn: OPENED,
    });
    expect(mercury.name).toBe("Mercury — CGM ALPHA");
    expect(mercury.bucket).toBe("liquid");
    expect(mercury.assetClass).toBe("real_estate");
    expect(mercury.holderId).toBeNull();
  });

  it("carry an Account Holder only when one is given", () => {
    const base = { name: 'עו"ש', currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED } as const;
    expect(buildMapAccount("a", { ...base, holderId: "eden" }).holderId).toBe("eden");
    expect(buildMapAccount("b", { ...base, holderId: "" }).holderId).toBeNull();
  });

  it("refuse an empty name, an unknown Bucket or Asset Class, and closing before opening", () => {
    const base = { name: "x", currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED } as const;
    expect(() => buildMapAccount("a", { ...base, name: "   " })).toThrow(InvalidMapAccountError);
    expect(() => buildMapAccount("a", { ...base, bucket: "property" as never })).toThrow(InvalidMapAccountError);
    expect(() => buildMapAccount("a", { ...base, assetClass: "bonds" as never })).toThrow(InvalidMapAccountError);
    expect(() => buildMapAccount("a", { ...base, closedOn: calendarDate(2026, 12, 3) })).toThrow(
      InvalidMapAccountError,
    );
  });

  it("leave the page once closed — even closed today", () => {
    const base = { name: "x", currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED } as const;
    expect(isListed(buildMapAccount("a", base))).toBe(true);
    expect(isListed(buildMapAccount("a", { ...base, closedOn: OPENED }))).toBe(false);
  });
});

describe("the derived old category", () => {
  it("round-trips the four categories the backfill maps", () => {
    expect(derivedCategory("liquid", "cash")).toBe("liquid");
    expect(derivedCategory("investments", "capital_market")).toBe("investments");
    expect(derivedCategory("pension", "capital_market")).toBe("pension");
    expect(derivedCategory("investments", "real_estate")).toBe("property");
  });

  it("is defined for every Bucket and Asset Class pair, by Bucket first", () => {
    const table = BUCKETS.flatMap((bucket) =>
      ASSET_CLASSES.map((assetClass) => `${bucket}/${assetClass} → ${derivedCategory(bucket, assetClass)}`),
    );
    expect(table).toEqual([
      "liquid/cash → liquid",
      "liquid/capital_market → liquid",
      "liquid/real_estate → liquid",
      "investments/cash → investments",
      "investments/capital_market → investments",
      "investments/real_estate → property",
      "pension/cash → pension",
      "pension/capital_market → pension",
      "pension/real_estate → pension",
    ]);
  });
});
