/**
 * Bank of Israel Rate — reading the שער יציג.
 *
 * Framework-free per ADR 0004. Nothing here fetches: it is handed the text Bank
 * of Israel returned and says what is in it.
 *
 * The source is Bank of Israel's public SDMX service, asked for the USD/ILS series
 * (`RER_USD_ILS`) over a range of days in CSV. A well-formed answer is a header
 * row and one row per day Bank of Israel published a rate; a day it did not — a
 * Saturday, a holiday, today before the rate is set — is simply absent. Anything
 * else is refused rather than half-read: a rate is the one figure on מיפוי nobody
 * types, so a wrong one would be believed.
 */

import { type CalendarDate, compareDates, tryParseDateKey } from "@/domain/time/calendar-date";

export interface BoiObservation {
  readonly on: CalendarDate;
  /** Shekels per dollar, as Bank of Israel states it — `3.291`. */
  readonly rate: number;
}

export class MalformedBoiResponseError extends Error {
  constructor(detail: string) {
    super(`Bank of Israel's response could not be read: ${detail}`);
    this.name = "MalformedBoiResponseError";
  }
}

const REQUIRED_COLUMNS = ["BASE_CURRENCY", "COUNTER_CURRENCY", "UNIT_MULT", "TIME_PERIOD", "OBS_VALUE"] as const;

/** A plain decimal: digits, at most one point, at most six places — what `fx_rates` holds. */
const RATE_PATTERN = /^\d+(\.\d{1,6})?$/;

/** One CSV row, honouring double quotes so a comment holding a comma cannot shift a column. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new MalformedBoiResponseError("an unterminated quoted field");
  cells.push(cell);
  return cells.map((value) => value.trim());
}

/**
 * Every USD/ILS observation in the response, oldest first. An empty list is a
 * well-formed answer — no rate was published in the range asked for.
 */
export function parseBoiRates(text: string): readonly BoiObservation[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  const header = lines[0];
  if (header === undefined) throw new MalformedBoiResponseError("it is empty");

  const columns = splitRow(header);
  const at = Object.fromEntries(
    REQUIRED_COLUMNS.map((name) => {
      const index = columns.indexOf(name);
      if (index < 0) throw new MalformedBoiResponseError(`there is no ${name} column`);
      return [name, index];
    }),
  ) as Record<(typeof REQUIRED_COLUMNS)[number], number>;

  const observations = lines.slice(1).map((line, row) => {
    const cells = splitRow(line);
    if (cells.length !== columns.length) {
      throw new MalformedBoiResponseError(`row ${row + 1} has ${cells.length} fields, the header ${columns.length}`);
    }
    const cell = (name: (typeof REQUIRED_COLUMNS)[number]) => cells[at[name]] ?? "";

    if (cell("BASE_CURRENCY") !== "USD" || cell("COUNTER_CURRENCY") !== "ILS") {
      throw new MalformedBoiResponseError(
        `row ${row + 1} is ${cell("BASE_CURRENCY")}/${cell("COUNTER_CURRENCY")}, not USD/ILS`,
      );
    }
    if (cell("UNIT_MULT") !== "0") {
      throw new MalformedBoiResponseError(`row ${row + 1} is scaled by 10^${cell("UNIT_MULT")}`);
    }
    const on = tryParseDateKey(cell("TIME_PERIOD"));
    if (on === null) throw new MalformedBoiResponseError(`row ${row + 1} has no valid date`);
    const value = cell("OBS_VALUE");
    if (!RATE_PATTERN.test(value) || Number(value) <= 0) {
      throw new MalformedBoiResponseError(`row ${row + 1} has the rate "${value}"`);
    }
    return { on, rate: Number(value) };
  });

  const ordered = [...observations].sort((left, right) => compareDates(left.on, right.on));
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (previous !== undefined && current !== undefined && compareDates(previous.on, current.on) === 0) {
      throw new MalformedBoiResponseError("the same day appears twice");
    }
  }
  return ordered;
}

export type BoiRateOn =
  | { readonly kind: "rate"; readonly observation: BoiObservation }
  | { readonly kind: "no-rate"; readonly on: CalendarDate };

/** The rate published for exactly that day, or the fact that none was. */
export function boiRateOn(observations: readonly BoiObservation[], on: CalendarDate): BoiRateOn {
  const observation = observations.find((candidate) => compareDates(candidate.on, on) === 0);
  return observation === undefined ? { kind: "no-rate", on } : { kind: "rate", observation };
}

/** The latest rate published on or before a day — what the day reads at. */
export function latestBoiRate(
  observations: readonly BoiObservation[],
  onOrBefore: CalendarDate,
): BoiObservation | null {
  let latest: BoiObservation | null = null;
  for (const observation of observations) {
    if (compareDates(observation.on, onOrBefore) > 0) continue;
    if (latest === null || compareDates(observation.on, latest.on) > 0) latest = observation;
  }
  return latest;
}
