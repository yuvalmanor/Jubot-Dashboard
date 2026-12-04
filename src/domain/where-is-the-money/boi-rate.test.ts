import { describe, expect, it } from "vitest";

import { calendarDate } from "@/domain/time/calendar-date";

import { MalformedBoiResponseError, boiRateOn, latestBoiRate, parseBoiRates } from "./boi-rate";

const HEADER =
  "SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS";
const row = (date: string, value: string) =>
  `RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,,${date},${value},YP`;

/** The shape Bank of Israel returned for 2026-11-25..2026-12-04: no rows for the weekend. */
const WELL_FORMED = [
  HEADER,
  row("2026-11-26", "3.334"),
  row("2026-11-27", "3.293"),
  row("2026-11-30", "3.315"),
  row("2026-12-04", "3.291"),
  "",
].join("\r\n");

describe("the Bank of Israel parser", () => {
  it("reads a well-formed response into dated rates, oldest first", () => {
    const rates = parseBoiRates(WELL_FORMED);
    expect(rates).toHaveLength(4);
    expect(rates[0]).toEqual({ on: calendarDate(2026, 11, 26), rate: 3.334 });
    expect(rates[3]).toEqual({ on: calendarDate(2026, 12, 4), rate: 3.291 });
    expect(boiRateOn(rates, calendarDate(2026, 12, 4))).toEqual({
      kind: "rate",
      observation: { on: calendarDate(2026, 12, 4), rate: 3.291 },
    });
  });

  it("reports a day with no rate, and reads that day at the latest one before it", () => {
    const rates = parseBoiRates(WELL_FORMED);
    const saturday = calendarDate(2026, 11, 28);
    expect(boiRateOn(rates, saturday)).toEqual({ kind: "no-rate", on: saturday });
    expect(latestBoiRate(rates, saturday)).toEqual({ on: calendarDate(2026, 11, 27), rate: 3.293 });
    expect(latestBoiRate(rates, calendarDate(2026, 11, 1))).toBeNull();
  });

  it("reads a range with no rate in it as no rates, not as an error", () => {
    expect(parseBoiRates(`${HEADER}\n`)).toEqual([]);
  });

  it("keeps its columns straight when a comment holds a comma", () => {
    const quoted = `RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,"holiday, rate set late",2026-12-03,3.27,YP`;
    expect(parseBoiRates(`${HEADER}\n${quoted}`)).toEqual([{ on: calendarDate(2026, 12, 3), rate: 3.27 }]);
  });

  it.each([
    ["an empty body", ""],
    ["an HTML error page", "<!DOCTYPE html><html dir=\"rtl\"><head><title>שגיאה</title></head></html>"],
    ["JSON from another endpoint", '{"key":"USD","currentExchangeRate":3.291}'],
    ["a missing rate column", HEADER.replace("OBS_VALUE", "VALUE") + "\n" + row("2026-12-04", "3.291")],
    ["another currency pair", `${HEADER}\n${row("2026-12-04", "3.291").replace("USD,ILS,ILS", "EUR,ILS,ILS")}`],
    ["a scaled series", `${HEADER}\n${row("2026-12-04", "3.291").replace(",Y,0,", ",Y,2,")}`],
    ["a rate that is not a number", `${HEADER}\n${row("2026-12-04", "n/a")}`],
    ["a zero rate", `${HEADER}\n${row("2026-12-04", "0")}`],
    ["a negative rate", `${HEADER}\n${row("2026-12-04", "-3.2")}`],
    ["an impossible date", `${HEADER}\n${row("2026-02-30", "3.291")}`],
    ["a short row", `${HEADER}\nRER_USD_ILS,D,USD,ILS`],
    ["the same day twice", `${HEADER}\n${row("2026-12-04", "3.291")}\n${row("2026-12-04", "3.3")}`],
  ])("refuses %s", (_label, text) => {
    expect(() => parseBoiRates(text)).toThrow(MalformedBoiResponseError);
  });
});
