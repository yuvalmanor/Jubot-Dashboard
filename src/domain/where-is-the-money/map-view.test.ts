import { describe, expect, it } from "vitest";

import { add, exchangeRate, money, sum } from "@/domain/money/money";

import { ASSET_CLASSES, BUCKETS } from "./account";
import { type MapLine, MissingMapRateError, mapView } from "./map-view";

const RATE = exchangeRate("USD", "ILS", 3.291);

const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");
const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");

/** The launch Accounts, with round invented figures. */
const LINES: readonly MapLine[] = [
  { id: "osh-yuval", name: 'עו"ש', bucket: "liquid", assetClass: "cash", amount: ILS(42_000) },
  { id: "osh-eden", name: 'עו"ש', bucket: "liquid", assetClass: "cash", amount: ILS(18_500.5) },
  { id: "mercury-alpha", name: "Mercury — CGM ALPHA", bucket: "liquid", assetClass: "real_estate", amount: USD(12_345.67) },
  { id: "psagot", name: "פסגות", bucket: "investments", assetClass: "capital_market", amount: ILS(300_000) },
  { id: "pension-yuval", name: "פנסיה", bucket: "pension", assetClass: "capital_market", amount: ILS(519_088) },
  { id: "hishtalmut-eden", name: "קרן השתלמות", bucket: "pension", assetClass: "cash", amount: ILS(80_000) },
];

describe("Map View", () => {
  const reading = mapView(LINES, RATE);

  it("converts each dollar line once, at the rate it is given", () => {
    const mercury = reading.lines.find((line) => line.id === "mercury-alpha");
    // 12,345.67 × 3.291 = 40,629.60 (40,629.59997 rounded half away from zero)
    expect(mercury?.inShekels).toEqual(ILS(40_629.6));
    expect(mercury?.amount).toEqual(USD(12_345.67));
    expect(reading.lines.find((line) => line.id === "psagot")?.inShekels).toEqual(ILS(300_000));
  });

  it("totals every line in shekels", () => {
    expect(reading.total).toEqual(ILS(42_000 + 18_500.5 + 40_629.6 + 300_000 + 519_088 + 80_000));
  });

  it("subtotals each Bucket, and the subtotals add up to the total exactly", () => {
    expect(reading.byBucket.liquid).toEqual(ILS(42_000 + 18_500.5 + 40_629.6));
    expect(reading.byBucket.investments).toEqual(ILS(300_000));
    expect(reading.byBucket.pension).toEqual(ILS(519_088 + 80_000));
    expect(sum(BUCKETS.map((bucket) => reading.byBucket[bucket]), "ILS")).toEqual(reading.total);
  });

  it("splits ₪ from $, each in its own currency and in shekels, adding up to the total", () => {
    expect(reading.byCurrency.USD.native).toEqual(USD(12_345.67));
    expect(reading.byCurrency.USD.inShekels).toEqual(ILS(40_629.6));
    expect(reading.byCurrency.ILS.native).toEqual(ILS(42_000 + 18_500.5 + 300_000 + 519_088 + 80_000));
    expect(add(reading.byCurrency.ILS.inShekels, reading.byCurrency.USD.inShekels)).toEqual(reading.total);
  });

  it("splits by Asset Class with פנסיוני, adding up to the total", () => {
    const { byAssetClass, total } = reading.assetClasses.withPension;
    expect(byAssetClass.cash).toEqual(ILS(42_000 + 18_500.5 + 80_000));
    expect(byAssetClass.capital_market).toEqual(ILS(300_000 + 519_088));
    expect(byAssetClass.real_estate).toEqual(ILS(40_629.6));
    expect(total).toEqual(reading.total);
    expect(sum(ASSET_CLASSES.map((assetClass) => byAssetClass[assetClass]), "ILS")).toEqual(reading.total);
  });

  it("splits by Asset Class without פנסיוני, leaving out exactly that Bucket", () => {
    const { byAssetClass, total } = reading.assetClasses.withoutPension;
    expect(byAssetClass.cash).toEqual(ILS(42_000 + 18_500.5));
    expect(byAssetClass.capital_market).toEqual(ILS(300_000));
    expect(byAssetClass.real_estate).toEqual(ILS(40_629.6));
    expect(add(total, reading.byBucket.pension)).toEqual(reading.total);
  });

  it("counts Mercury under נזילות by Bucket and under נדל\"ן by Asset Class, once each", () => {
    const onlyMercury = mapView(
      LINES.filter((line) => line.id === "mercury-alpha"),
      RATE,
    );
    expect(onlyMercury.byBucket).toEqual({ liquid: ILS(40_629.6), investments: ILS(0), pension: ILS(0) });
    expect(onlyMercury.assetClasses.withPension.byAssetClass).toEqual({
      cash: ILS(0),
      capital_market: ILS(0),
      real_estate: ILS(40_629.6),
    });
    expect(onlyMercury.total).toEqual(ILS(40_629.6));
  });

  it("reads the same dollar balance differently at a different rate", () => {
    const later = mapView(LINES, exchangeRate("USD", "ILS", 3.5));
    expect(later.byCurrency.USD.inShekels).toEqual(ILS(43_209.85));
    expect(later.byCurrency.ILS).toEqual(reading.byCurrency.ILS);
  });

  it("refuses to read a dollar line without a rate, rather than counting it as nothing", () => {
    expect(() => mapView(LINES, null)).toThrow(MissingMapRateError);
    expect(mapView(LINES.filter((line) => line.amount.currency === "ILS"), null).byCurrency.USD.native).toEqual(
      USD(0),
    );
  });

  it("reads an empty page as zero everywhere", () => {
    const empty = mapView([], RATE);
    expect(empty.total).toEqual(ILS(0));
    expect(empty.lines).toEqual([]);
  });
});

describe("Map View over typed, Project and RSU lines", () => {
  // The three sources together, as the page hands them in. Map View is not told
  // which is which; each counts in every figure exactly once.
  const PROJECT_LINES: readonly MapLine[] = [
    { id: "project:cgm1", name: "CGM 1", bucket: "investments", assetClass: "real_estate", amount: USD(98_000) },
    { id: "project:meteor", name: "Meteor 6", bucket: "investments", assetClass: "real_estate", amount: ILS(245_000) },
  ];
  const RSU_LINES: readonly MapLine[] = [
    { id: "rsu:qualified", name: "RSU — עברו שנתיים", bucket: "investments", assetClass: "capital_market", amount: USD(10_020) },
    { id: "rsu:unqualified", name: "RSU — טרם עברו שנתיים", bucket: "investments", assetClass: "capital_market", amount: USD(6_262.5) },
  ];
  const all = mapView([...LINES, ...PROJECT_LINES, ...RSU_LINES], RATE);
  const typedOnly = mapView(LINES, RATE);

  // 98,000 × 3.291 = 322,518; 10,020 × 3.291 = 32,975.82; 6,262.5 × 3.291 = 20,609.8875 → 20,609.89
  const cgm1 = ILS(322_518);
  const qualified = ILS(32_975.82);
  const unqualified = ILS(20_609.89);

  it("adds every Project and RSU line to the total", () => {
    expect(all.total).toEqual(sum([typedOnly.total, cgm1, ILS(245_000), qualified, unqualified], "ILS"));
  });

  it("counts them under השקעות, and leaves the other Buckets as they were", () => {
    expect(all.byBucket.investments).toEqual(sum([ILS(300_000), cgm1, ILS(245_000), qualified, unqualified], "ILS"));
    expect(all.byBucket.liquid).toEqual(typedOnly.byBucket.liquid);
    expect(all.byBucket.pension).toEqual(typedOnly.byBucket.pension);
    expect(sum(BUCKETS.map((bucket) => all.byBucket[bucket]), "ILS")).toEqual(all.total);
  });

  it("counts the dollar ones in the $ share and the shekel one in the ₪ share", () => {
    expect(all.byCurrency.USD.native).toEqual(USD(12_345.67 + 98_000 + 10_020 + 6_262.5));
    expect(all.byCurrency.ILS.native).toEqual(add(typedOnly.byCurrency.ILS.native, ILS(245_000)));
    expect(add(all.byCurrency.ILS.inShekels, all.byCurrency.USD.inShekels)).toEqual(all.total);
  });

  it("counts Projects as נדל\"ן and RSU as שוק ההון, with and without פנסיוני", () => {
    for (const split of [all.assetClasses.withPension, all.assetClasses.withoutPension]) {
      const before = split === all.assetClasses.withPension
        ? typedOnly.assetClasses.withPension
        : typedOnly.assetClasses.withoutPension;
      expect(split.byAssetClass.real_estate).toEqual(sum([before.byAssetClass.real_estate, cgm1, ILS(245_000)], "ILS"));
      expect(split.byAssetClass.capital_market).toEqual(
        sum([before.byAssetClass.capital_market, qualified, unqualified], "ILS"),
      );
      expect(split.byAssetClass.cash).toEqual(before.byAssetClass.cash);
    }
    expect(all.assetClasses.withPension.total).toEqual(all.total);
  });
});
