"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  closeMapAccount,
  findMapAccount,
  insertMapAccount,
  renameMapAccount,
  saveBalance,
  setMapAccountAssetClass,
} from "@/db/where-is-the-money";
import { listPeople } from "@/db/people";
import { InvalidMoneyError, isCurrency, parseMoneyInput } from "@/domain/money/money";
import {
  InvalidMapAccountError,
  buildMapAccount,
  isAssetClass,
  isBucket,
  normaliseName,
} from "@/domain/where-is-the-money/account";
import { BalanceUpdateRefusedError, recordBalance } from "@/domain/where-is-the-money/balance-history";
import { dateOf } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

/**
 * Every write on מיפוי. Either Person may write any line — nothing here is one
 * Person's own — and the date of a balance is always today's, never typed.
 */

const PAGE = "/where-is-the-money";

export type MapErrorCode =
  | "bad-account"
  | "bad-amount"
  | "duplicate-name"
  | "unknown-account"
  | "refused"
  | "failed";

/** The old unique index on (holder, name) still counts closed Accounts. */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function readText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function backTo(params: Record<string, string>): never {
  const search = new URLSearchParams(params).toString();
  redirect(search.length === 0 ? PAGE : `${PAGE}?${search}`);
}

function failureOf(error: unknown): { code: MapErrorCode; detail: string } {
  if (error instanceof InvalidMapAccountError) return { code: "bad-account", detail: error.message };
  if (error instanceof InvalidMoneyError) return { code: "bad-amount", detail: error.message };
  if (error instanceof BalanceUpdateRefusedError) return { code: "refused", detail: error.message };
  if (isUniqueViolation(error)) {
    return { code: "duplicate-name", detail: "יש כבר חשבון בשם הזה על שם אותו אדם, גם אם הוא סגור." };
  }
  return { code: "failed", detail: error instanceof Error ? error.message : String(error) };
}

// --- typing over a balance ----------------------------------------------------

export type BalanceSaveResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * The in-place editor's write. It answers rather than redirects, so the field can
 * say what was wrong and stay open; on success the page re-renders with the new
 * figure, dated today.
 */
export async function updateBalance(form: FormData): Promise<BalanceSaveResult> {
  await requireHouseholdEmail();

  try {
    const account = await findMapAccount(readText(form, "accountId"));
    if (account === null) return { ok: false, message: "החשבון אינו קיים." };

    const amount = parseMoneyInput(readText(form, "amount"), account.currency);
    if (amount === null) return { ok: false, message: "יש להקליד סכום. יתרה ריקה אינה אפס." };

    await saveBalance(recordBalance(account, dateOf(new Date()), amount));
  } catch (error) {
    if (error instanceof InvalidMoneyError) return { ok: false, message: "זה אינו סכום. לדוגמה: 12,500.40" };
    if (error instanceof BalanceUpdateRefusedError) return { ok: false, message: error.message };
    return { ok: false, message: "השמירה נכשלה." };
  }

  revalidatePath(PAGE);
  return { ok: true };
}

// --- adding an Account ----------------------------------------------------------

/**
 * "+ חשבון" at the foot of a Bucket. The Bucket comes from where it was clicked;
 * the form asks for name, currency, Asset Class, Account Holder (optional) and the
 * current amount, which becomes today's balance in the same transaction.
 */
export async function addAccount(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  let name = "";

  try {
    const bucket = readText(form, "bucket");
    const assetClass = readText(form, "assetClass");
    const currency = readText(form, "currency");
    if (!isBucket(bucket)) throw new InvalidMapAccountError("קבוצה לא ידועה");
    if (!isAssetClass(assetClass)) throw new InvalidMapAccountError("יש לבחור אפיק");
    if (!isCurrency(currency)) throw new InvalidMapAccountError("יש לבחור מטבע");

    const holderId = readText(form, "holderId");
    if (holderId.length > 0) {
      const people = await listPeople();
      if (!people.some((person) => person.id === holderId)) throw new InvalidMapAccountError("אדם לא ידוע");
    }

    const today = dateOf(new Date());
    const account = buildMapAccount(crypto.randomUUID(), {
      name: readText(form, "name"),
      currency,
      bucket,
      assetClass,
      holderId: holderId.length === 0 ? null : holderId,
      openedOn: today,
    });
    name = account.name;

    const amount = parseMoneyInput(readText(form, "amount"), currency);
    if (amount === null) throw new InvalidMoneyError("יש להקליד את הסכום הנוכחי");

    await insertMapAccount(account, recordBalance(account, today, amount));
  } catch (error) {
    const { code, detail } = failureOf(error);
    backTo({ error: code, detail });
  }

  revalidatePath(PAGE);
  backTo({ done: `added:${name}` });
}

// --- managing an Account --------------------------------------------------------

async function requireOpenAccount(form: FormData) {
  const account = await findMapAccount(readText(form, "accountId"));
  if (account === null) backTo({ error: "unknown-account" });
  if (account.closedOn !== null) backTo({ error: "refused", detail: `${account.name} כבר סגור` });
  return account;
}

export async function renameAccount(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  const account = await requireOpenAccount(form);
  let name = account.name;

  try {
    name = normaliseName(readText(form, "name"));
    await renameMapAccount(account.id, name);
  } catch (error) {
    const { code, detail } = failureOf(error);
    backTo({ error: code, detail });
  }

  revalidatePath(PAGE);
  backTo({ done: `renamed:${name}` });
}

export async function changeAssetClass(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  const account = await requireOpenAccount(form);

  try {
    const assetClass = readText(form, "assetClass");
    if (!isAssetClass(assetClass)) throw new InvalidMapAccountError("אפיק לא ידוע");
    await setMapAccountAssetClass(account, assetClass);
  } catch (error) {
    const { code, detail } = failureOf(error);
    backTo({ error: code, detail });
  }

  revalidatePath(PAGE);
  backTo({ done: `asset-class:${account.name}` });
}

/** Closing takes the Account off the page today. Its history stays exactly where it was. */
export async function closeAccount(form: FormData): Promise<void> {
  await requireHouseholdEmail();
  const account = await requireOpenAccount(form);

  try {
    await closeMapAccount(account.id, dateOf(new Date()));
  } catch (error) {
    const { code, detail } = failureOf(error);
    backTo({ error: code, detail });
  }

  revalidatePath(PAGE);
  backTo({ done: `closed:${account.name}` });
}
