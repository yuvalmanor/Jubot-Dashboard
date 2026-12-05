"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { findPersonByEmail } from "@/db/people";
import {
  saveAllocationTargets,
  saveAppreciation,
  saveConcentrationAccounts,
  saveFeeSchedule,
  saveGpWindow,
  saveMarketMovingAccounts,
  saveRsuAccount,
  saveTaxRates,
} from "@/db/settings";
import { InvalidMoneyError, parseMoneyInput } from "@/domain/money/money";
import {
  InvalidAllocationTargetError,
  InvalidAppreciationError,
  buildAllocationTargets,
  buildAppreciationAssumption,
} from "@/domain/networth/net-worth-analytics";
import {
  type GpWindowBasis,
  InvalidGpWindowError,
  InvalidSharePriceError,
  buildGpWindow,
  isGpWindowBasis,
  parseSharePriceInput,
} from "@/domain/rsu/rsu-position";
import {
  InvalidFeeScheduleError,
  InvalidTaxRatesError,
  buildFeeSchedule,
  buildTaxRates,
} from "@/domain/rsu/rsu-tax";
import { ASSET_CATEGORIES } from "@/domain/snapshot/snapshot";
import { requireHouseholdEmail } from "@/session";

/**
 * The household's dials. Nothing written here is a measurement — these are the
 * numbers the household chose — so every one of them is stored rather than
 * compiled in, and every screen that uses one says which one it used.
 *
 * Either Person may set any of them: an assumption about property or a רצוי
 * target is a household position, not one Person's own naming.
 */

export type SettingsErrorCode =
  | "no-person"
  | "bad-appreciation"
  | "bad-targets"
  | "bad-gp-window"
  | "bad-tax-rates"
  | "bad-fees"
  | "failed";

interface Outcome {
  readonly code: SettingsErrorCode | null;
  readonly detail?: string;
  readonly done?: string;
}

function backTo(outcome: Outcome): never {
  const params = new URLSearchParams();
  if (outcome.code !== null) params.set("error", outcome.code);
  if (outcome.detail !== undefined) params.set("detail", outcome.detail);
  if (outcome.done !== undefined) params.set("done", outcome.done);
  const search = params.toString();
  redirect(search.length === 0 ? "/settings" : `/settings?${search}`);
}

function failureFor(error: unknown): Outcome {
  if (error instanceof InvalidAppreciationError) {
    return { code: "bad-appreciation", detail: error.message };
  }
  if (error instanceof InvalidAllocationTargetError) {
    return { code: "bad-targets", detail: error.message };
  }
  if (error instanceof InvalidGpWindowError) {
    return { code: "bad-gp-window", detail: error.message };
  }
  if (error instanceof InvalidTaxRatesError) {
    return { code: "bad-tax-rates", detail: error.message };
  }
  if (
    error instanceof InvalidFeeScheduleError ||
    error instanceof InvalidSharePriceError ||
    error instanceof InvalidMoneyError
  ) {
    return { code: "bad-fees", detail: error.message };
  }
  return { code: "failed" };
}

function readText(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}

/**
 * A percentage as the household types it — `3`, `3.5`, blank for none — read into
 * whole basis points. Blank is nought rather than a refusal: "we assume nothing"
 * is a position, and it is the one the system starts from.
 */
function readBasisPoints(
  form: FormData,
  field: string,
  what: string,
  fail: (message: string) => Error,
): number {
  const text = readText(form, field).trim().replace("%", "");
  if (text.length === 0) return 0;

  const percent = Number(text);
  if (!Number.isFinite(percent)) {
    throw fail(`${what} is not a number: ${JSON.stringify(text)}`);
  }
  const basisPoints = Math.round(percent * 100);
  if (Math.abs(percent * 100 - basisPoints) > 1e-9) {
    throw fail(`${what} is finer than a hundredth of a percent`);
  }
  return basisPoints;
}

async function requireSignedIn(): Promise<void> {
  const email = await requireHouseholdEmail();
  const person = await findPersonByEmail(email);
  if (person === null) {
    backTo({ code: "no-person", detail: email });
  }
}

async function run(work: () => Promise<Outcome>): Promise<never> {
  let outcome: Outcome;
  try {
    outcome = await work();
  } catch (error) {
    outcome = failureFor(error);
  }
  revalidatePath("/settings");
  revalidatePath("/net-worth");
  // The RSU screen prices every sale off the window, the rates and the fees below.
  revalidatePath("/rsu");
  // The dashboard carries the reconciliation, which reads the marks below.
  revalidatePath("/");
  // מיפוי steps the account named below aside for the RSU lines.
  revalidatePath("/where-is-the-money");
  backTo(outcome);
}

/** The property-appreciation assumption. A setting, so it can be argued with. */
export async function setAppreciation(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const assumption = buildAppreciationAssumption(
      readBasisPoints(
        form,
        "appreciation",
        "הנחת עליית הערך",
        (message) => new InvalidAppreciationError(message),
      ),
    );
    await saveAppreciation(assumption);
    return { code: null, done: "appreciation" };
  });
}

/** The רצוי targets, written as one set — a bucket left blank is left untargeted. */
export async function setAllocationTargets(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const targets = buildAllocationTargets(
      ASSET_CATEGORIES.map((category) => ({
        category,
        basisPoints: readBasisPoints(
          form,
          `target:${category}`,
          `היעד ל־${category}`,
          (message) => new InvalidAllocationTargetError(message),
        ),
      })),
    );
    await saveAllocationTargets(targets);
    return { code: null, done: "targets" };
  });
}

/**
 * Which accounts a concentration is watched on. Named by id rather than matched on
 * a name, so renaming the Apple RSU account cannot silently make the concentration
 * read as nothing.
 */
export async function setConcentrationAccounts(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const ids = form.getAll("accountId").filter((value): value is string => typeof value === "string");
    await saveConcentrationAccounts(ids);
    return { code: null, done: "concentration" };
  });
}

/**
 * Which accounts move on their own. This is the one judgement in the change
 * decomposition, and it is the household's: two snapshots record positions and
 * not flows, so nothing in the data can say whether a fund grew or was paid into.
 * Marking none of them is a position — everything that moved reads as money added
 * — and it is where the system starts.
 */
export async function setMarketMovingAccounts(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const ids = form.getAll("accountId").filter((value): value is string => typeof value === "string");
    await saveMarketMovingAccounts(ids);
    return { code: null, done: "market-moving" };
  });
}

/**
 * The GP estimation window. The one setting here that is not a preference but an
 * open question of fact: which window סעיף 102 means is what the household checks
 * against an ESOP statement. It is a setting precisely so that answer costs a form
 * submission rather than a deploy.
 *
 * Estimates already taken keep the window they were taken under, and the RSU screen
 * flags them against this one — changing this corrects the next reading rather than
 * silently rewriting the last.
 */
export async function setGpWindow(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const basis = readText(form, "basis");
    if (!isGpWindowBasis(basis)) {
      throw new InvalidGpWindowError(`בסיס חלון לא מוכר: ${JSON.stringify(basis)}`);
    }

    await saveGpWindow(
      buildGpWindow({
        basis: basis as GpWindowBasis,
        before: readWholeDays(form, "before"),
        after: readWholeDays(form, "after"),
        includesGrantDay: readText(form, "includesGrantDay") === "on",
      }),
    );
    return { code: null, done: "gp-window" };
  });
}

/**
 * Which מיפוי account carries the RSU position. Naming one is what makes the
 * holding derived: from then on that account's balance is worked out from the
 * recorded grants, vests and sales at the price the snapshot itself records, and
 * the restatement form stops offering a box to type it into. It is what the sheet
 * could not do, and why its RSU figure drifted from its own grant tables.
 */
export async function setRsuAccount(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    const accountId = readText(form, "accountId").trim();
    await saveRsuAccount(accountId.length === 0 ? null : accountId);
    return { code: null, done: "rsu-account" };
  });
}

/**
 * The two rates a sale meets. They are the household's reading of סעיף 102 and
 * not a fact of the world, so they sit in a form: a rate that could only move by
 * shipping a deploy stops reading as a belief and starts reading as a fact.
 */
export async function setTaxRates(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    await saveTaxRates(
      buildTaxRates({
        ordinaryBasisPoints: readBasisPoints(
          form,
          "ordinary",
          "שיעור המס השולי",
          (message) => new InvalidTaxRatesError(message),
        ),
        capitalGainsBasisPoints: readBasisPoints(
          form,
          "capitalGains",
          "שיעור מס רווח ההון",
          (message) => new InvalidTaxRatesError(message),
        ),
      }),
    );
    return { code: null, done: "tax-rates" };
  });
}

/**
 * What the broker and the trustee charge. Facts about them rather than about the
 * code, and they come off the net — never off the taxable base, which would
 * reduce a tax on a figure the tax authority never saw reduced.
 *
 * Denominated in dollars, because the RSU position is a dollar holding and a fee
 * quoted elsewhere would need a rate nobody named.
 */
export async function setFees(form: FormData): Promise<void> {
  await requireSignedIn();

  await run(async () => {
    await saveFeeSchedule(
      buildFeeSchedule({
        brokerPerShare: parseSharePriceInput(readText(form, "brokerPerShare"), "USD"),
        brokerFlat: parseMoneyInput(readText(form, "brokerFlat"), "USD"),
        trusteeBasisPoints: readBasisPoints(
          form,
          "trustee",
          "עמלת הנאמן",
          (message) => new InvalidFeeScheduleError(message),
        ),
      }),
    );
    return { code: null, done: "fees" };
  });
}

function readWholeDays(form: FormData, field: string): number {
  const text = readText(form, field).trim();
  if (text.length === 0) return 0;

  const value = Number(text);
  if (!Number.isFinite(value)) {
    throw new InvalidGpWindowError(`מספר ימים לא תקין: ${JSON.stringify(text)}`);
  }
  return value;
}
