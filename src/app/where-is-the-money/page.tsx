import type { Route } from "next";
import Link from "next/link";

import { AppHeader } from "@/components/app-header";
import { DatabaseNotConfiguredError } from "@/db/client";
import type { DatedRate } from "@/db/money-settings";
import { type Person, findPersonByEmail, listPeople } from "@/db/people";
import { type UsdRateReading, readUsdRate } from "@/db/usd-rate";
import { loadBalanceUpdates, loadMapAccounts } from "@/db/where-is-the-money";
import { type Currency, type Money, format, ratio, toDecimalString } from "@/domain/money/money";
import {
  ASSET_CLASSES,
  ASSET_CLASS_LABELS,
  BUCKETS,
  BUCKET_LABELS,
  type Bucket,
  type MapAccount,
  isListed,
} from "@/domain/where-is-the-money/account";
import {
  type DatedBalance,
  STALE_AFTER_DAYS,
  type Staleness,
  agoLabel,
  balanceOn,
  stalenessOf,
} from "@/domain/where-is-the-money/balance-history";
import { type MapLine, type MapReading, mapView } from "@/domain/where-is-the-money/map-view";
import { type CalendarDate, dateOf, datesEqual, formatDate } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import { type MapErrorCode, addAccount, changeAssetClass, closeAccount, renameAccount } from "./actions";
import { BalanceEditor } from "./balance-editor";

export const dynamic = "force-dynamic";

/**
 * Where Is The Money (מיפוי) — where the household's money sits right now, and how
 * much is in each place. One page of current balances: click a figure, type it,
 * done. The dated history beneath it builds up on its own (ADR 0007).
 *
 * Every figure here comes out of Map View; the page adds nothing up itself.
 */

const PAGE = "/where-is-the-money";
const CURRENCIES: readonly Currency[] = ["ILS", "USD"];
const CURRENCY_LABELS: Record<Currency, string> = { ILS: "₪ שקל", USD: "$ דולר" };

interface SearchParams {
  error?: string | string[];
  detail?: string | string[];
  done?: string | string[];
  pension?: string | string[];
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function WhereIsTheMoneyPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const email = await requireHouseholdEmail();
  const params = await searchParams;
  const loaded = await loadPage(email);
  const withPension = first(params.pension) !== "0";

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <AppHeader
        email={email}
        person={loaded.kind === "ok" ? loaded.person : null}
        title="מיפוי"
        subtitle="איפה הכסף שלנו נמצא עכשיו, וכמה יש בכל מקום"
        back={{ href: "/", label: "ראשי" }}
      />

      <main className="mt-6 space-y-6 sm:mt-8">
        <Notices error={first(params.error)} detail={first(params.detail)} done={first(params.done)} />

        {loaded.kind === "ok" ? (
          <Dashboard loaded={loaded} withPension={withPension} />
        ) : (
          <div className="rounded-lg bg-amber-50 p-4">
            <p className="font-medium text-amber-900">לא ניתן לקרוא את המיפוי</p>
            <p className="mt-1 text-sm text-amber-800">{loaded.reason}</p>
          </div>
        )}
      </main>
    </div>
  );
}

// --- loading -----------------------------------------------------------------

interface Row {
  readonly account: MapAccount;
  readonly balance: DatedBalance | null;
  readonly staleness: Staleness | null;
}

type Loaded =
  | {
      kind: "ok";
      person: Person;
      people: readonly Person[];
      today: CalendarDate;
      rows: readonly Row[];
      rate: UsdRateReading;
      reading: MapReading;
      /** Dollar lines left out of every figure because no rate is stored at all. */
      unconverted: readonly Row[];
    }
  | { kind: "unavailable"; reason: string };

async function loadPage(email: string): Promise<Loaded> {
  try {
    const person = await findPersonByEmail(email);
    if (person === null) {
      return {
        kind: "unavailable",
        reason: `הכתובת ${email} אינה משויכת לאף אדם בטבלת people. יש לעדכן את שתי הכתובות במסד (ראו README).`,
      };
    }
    const now = new Date();
    const today = dateOf(now);
    const [people, accounts, updates, rate] = await Promise.all([
      listPeople(),
      loadMapAccounts(),
      loadBalanceUpdates(),
      readUsdRate(now),
    ]);

    const rows: Row[] = accounts.filter(isListed).map((account) => {
      const balance = balanceOn(account, updates, today);
      return { account, balance, staleness: balance === null ? null : stalenessOf(balance.on, today) };
    });

    const priced = rows.filter((row) => row.balance !== null);
    const unconverted = rate.rate === null ? priced.filter((row) => row.account.currency !== "ILS") : [];
    const lines: MapLine[] = priced
      .filter((row) => !unconverted.includes(row))
      .map((row) => ({
        id: row.account.id,
        name: row.account.name,
        bucket: row.account.bucket,
        assetClass: row.account.assetClass,
        amount: (row.balance as DatedBalance).amount,
      }));

    return { kind: "ok", person, people, today, rows, rate, reading: mapView(lines, rate.rate), unconverted };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { kind: "unavailable", reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    }
    return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

// --- the page ----------------------------------------------------------------

function Dashboard({ loaded, withPension }: { loaded: Extract<Loaded, { kind: "ok" }>; withPension: boolean }) {
  const { reading, rows, rate, people, today, unconverted } = loaded;
  const inShekels = new Map(reading.lines.map((line) => [line.id, line.inShekels]));
  const holderName = (id: string | null) =>
    id === null ? null : (people.find((person) => person.id === id)?.displayName ?? id);
  const unpriced = rows.filter((row) => row.balance === null).length;

  return (
    <>
      <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby="total-heading">
        <h2 id="total-heading" className="text-[13px] font-medium text-stone-500">
          סך הכול
        </h2>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <bdi className="tabular text-4xl font-semibold sm:text-5xl" data-testid="map-total">
            {format(reading.total, { withMinorUnits: false })}
          </bdi>
          <RateNote rate={rate} today={today} />
        </div>
        {unpriced === 0 ? null : (
          <p className="mt-3 text-sm text-stone-500">
            {unpriced === 1 ? "חשבון אחד עוד ללא יתרה" : `${unpriced} חשבונות עוד ללא יתרה`} — לא נספרים בסכום עד
            שתוקלד להם יתרה.
          </p>
        )}
        {unconverted.length === 0 ? null : (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="alert">
            אין שער דולר שמור כלל, ולכן חשבונות הדולר אינם נספרים באף סכום:{" "}
            {unconverted.map((row) => row.account.name).join(", ")}.
          </p>
        )}
      </section>

      <section className="grid gap-4 md:grid-cols-3" aria-label="פילוחים">
        <Breakdown
          title="לפי מטבע"
          total={reading.total}
          rows={CURRENCIES.map((currency) => ({
            key: currency,
            label: CURRENCY_LABELS[currency],
            amount: reading.byCurrency[currency].inShekels,
            native: currency === "ILS" ? null : reading.byCurrency[currency].native,
          }))}
        />
        <Breakdown
          title="לפי קבוצה"
          total={reading.total}
          rows={BUCKETS.map((bucket) => ({
            key: bucket,
            label: BUCKET_LABELS[bucket],
            amount: reading.byBucket[bucket],
            native: null,
          }))}
        />
        <AssetClassBreakdown reading={reading} withPension={withPension} />
      </section>

      {BUCKETS.map((bucket) => (
        <BucketSection
          key={bucket}
          bucket={bucket}
          subtotal={reading.byBucket[bucket]}
          rows={rows.filter((row) => row.account.bucket === bucket)}
          inShekels={inShekels}
          holderName={holderName}
          people={people}
        />
      ))}
    </>
  );
}

const DAY_FORMAT = (date: CalendarDate) => formatDate(date);

function RateNote({ rate, today }: { rate: UsdRateReading; today: CalendarDate }) {
  const stored: DatedRate | null = rate.rate;
  if (stored === null) {
    return (
      <p className="text-sm text-amber-800" role="alert">
        אין שער דולר שמור, וגם לא ניתן היה להביא אחד מבנק ישראל.
      </p>
    );
  }
  const asOf = dateOf(stored.asOf);
  return (
    <div className="text-sm text-stone-600" data-testid="rate-note">
      <p>
        {rate.fromBoi ? "שער יציג" : "שער שמור (לא של בנק ישראל)"}{" "}
        <bdi className="tabular font-medium text-stone-900">{stored.rate}</bdi> ₪ לדולר · מיום{" "}
        <bdi>{DAY_FORMAT(asOf)}</bdi>
      </p>
      {rate.freshness.kind === "failed" ? (
        <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-amber-900" role="alert">
          לא ניתן היה להביא את השער של היום מבנק ישראל — מוצג השער האחרון השמור, מיום {DAY_FORMAT(asOf)}.
        </p>
      ) : datesEqual(asOf, today) ? null : (
        <p className="mt-1 text-stone-500">בנק ישראל טרם פרסם שער להיום; זה האחרון שפורסם.</p>
      )}
    </div>
  );
}

function share(part: Money, total: Money): string {
  const value = ratio(part, total);
  return value === null ? "" : `${Math.round(value * 100)}%`;
}

interface BreakdownRow {
  readonly key: string;
  readonly label: string;
  readonly amount: Money;
  /** The same figure in its own currency, when that is not shekels. */
  readonly native: Money | null;
}

function Breakdown({
  title,
  total,
  rows,
  control,
}: {
  title: string;
  total: Money;
  rows: readonly BreakdownRow[];
  control?: React.ReactNode;
}) {
  return (
    <div className="rounded-card bg-surface shadow-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-stone-500">{title}</h3>
        {control}
      </div>
      <table className="mt-2 w-full text-sm">
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="align-baseline">
              <th scope="row" className="py-1 text-start font-normal text-stone-700">
                {row.label}
              </th>
              <td className="py-1 text-end">
                <bdi className="tabular font-medium">{format(row.amount, { withMinorUnits: false })}</bdi>
                {row.native === null ? null : (
                  <bdi className="tabular block text-xs text-stone-500">
                    {format(row.native, { withMinorUnits: false })}
                  </bdi>
                )}
              </td>
              <td className="w-12 py-1 text-end text-xs text-stone-500 tabular">{share(row.amount, total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AssetClassBreakdown({ reading, withPension }: { reading: MapReading; withPension: boolean }) {
  const split = withPension ? reading.assetClasses.withPension : reading.assetClasses.withoutPension;
  const toggle = (withPension ? `${PAGE}?pension=0` : PAGE) as Route;
  return (
    <Breakdown
      title="לפי אפיק"
      total={split.total}
      rows={ASSET_CLASSES.map((assetClass) => ({
        key: assetClass,
        label: ASSET_CLASS_LABELS[assetClass],
        amount: split.byAssetClass[assetClass],
        native: null,
      }))}
      control={
        <Link
          href={toggle}
          scroll={false}
          role="switch"
          aria-checked={withPension}
          className="flex items-center gap-1.5 text-xs text-stone-600 hover:text-stone-900"
        >
          <span
            aria-hidden="true"
            className={`inline-block h-3.5 w-3.5 rounded-sm border ${
              withPension ? "border-stone-900 bg-stone-900" : "border-stone-400 bg-transparent"
            }`}
          />
          כולל פנסיוני
        </Link>
      }
    />
  );
}

// --- a Bucket and its lines ----------------------------------------------------

function BucketSection({
  bucket,
  subtotal,
  rows,
  inShekels,
  holderName,
  people,
}: {
  bucket: Bucket;
  subtotal: Money;
  rows: readonly Row[];
  inShekels: ReadonlyMap<string, Money>;
  holderName: (id: string | null) => string | null;
  people: readonly Person[];
}) {
  return (
    <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby={`bucket-${bucket}`}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={`bucket-${bucket}`} className="text-lg font-semibold">
          {BUCKET_LABELS[bucket]}
        </h2>
        <bdi className="tabular text-lg font-semibold" data-testid={`subtotal-${bucket}`}>
          {format(subtotal, { withMinorUnits: false })}
        </bdi>
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-stone-500">אין כאן עדיין חשבונות.</p>
      ) : (
        <ul className="mt-3 divide-y divide-stone-900/5">
          {rows.map((row) => (
            <AccountLine
              key={row.account.id}
              row={row}
              inShekels={inShekels.get(row.account.id) ?? null}
              holder={holderName(row.account.holderId)}
            />
          ))}
        </ul>
      )}

      <details className="mt-4">
        <summary className="inline-block cursor-pointer rounded-lg px-2 py-1 text-sm font-medium text-stone-700 hover:bg-stone-900/5">
          + חשבון
        </summary>
        <AddAccountForm bucket={bucket} people={people} />
      </details>
    </section>
  );
}

function AccountLine({ row, inShekels, holder }: { row: Row; inShekels: Money | null; holder: string | null }) {
  const { account, balance, staleness } = row;
  const stale = staleness?.stale ?? false;

  return (
    <li
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 ${stale ? "opacity-50" : ""}`}
      data-account={account.id}
      data-stale={stale ? "true" : "false"}
    >
      <div className="min-w-0">
        <p className="font-medium">
          <bdi>{account.name}</bdi>
          {holder === null ? null : <span className="ms-2 text-sm font-normal text-stone-500">{holder}</span>}
        </p>
        <p className="text-xs text-stone-500">
          {ASSET_CLASS_LABELS[account.assetClass]}
          {" · "}
          {staleness === null ? "טרם עודכן" : `עודכן ${agoLabel(staleness.days)}`}
          {stale ? ` · לא עודכן ${STALE_AFTER_DAYS} יום ומעלה` : null}
        </p>
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-stone-500 hover:text-stone-900">ניהול</summary>
          <ManageAccount account={account} />
        </details>
      </div>

      <div className="text-end">
        <BalanceEditor
          accountId={account.id}
          label={account.name}
          defaultValue={balance === null ? "" : toDecimalString(balance.amount)}
        >
          <bdi className="tabular text-lg font-semibold">{balance === null ? "—" : format(balance.amount)}</bdi>
        </BalanceEditor>
        {inShekels === null || account.currency === "ILS" ? null : (
          <p className="text-sm text-stone-500">
            <span aria-hidden="true">≈ </span>
            <bdi className="tabular">{format(inShekels)}</bdi>
          </p>
        )}
      </div>
    </li>
  );
}

function ManageAccount({ account }: { account: MapAccount }) {
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-sunken/60 p-3 text-sm">
      <form action={renameAccount} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="accountId" value={account.id} />
        <label className="block">
          <span className="block text-xs text-stone-600">שם</span>
          <input
            name="name"
            defaultValue={account.name}
            required
            maxLength={60}
            className="mt-0.5 rounded-md bg-surface px-2 py-1"
          />
        </label>
        <SmallButton>שינוי שם</SmallButton>
      </form>

      <form action={changeAssetClass} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="accountId" value={account.id} />
        <label className="block">
          <span className="block text-xs text-stone-600">אפיק</span>
          <select name="assetClass" defaultValue={account.assetClass} className="mt-0.5 rounded-md bg-surface px-2 py-1">
            {ASSET_CLASSES.map((assetClass) => (
              <option key={assetClass} value={assetClass}>
                {ASSET_CLASS_LABELS[assetClass]}
              </option>
            ))}
          </select>
        </label>
        <SmallButton>שינוי אפיק</SmallButton>
      </form>

      <form action={closeAccount} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="accountId" value={account.id} />
        <button
          type="submit"
          className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
        >
          סגירת החשבון
        </button>
        <span className="text-xs text-stone-500">יורד מהעמוד; ההיסטוריה שלו נשמרת.</span>
      </form>
    </div>
  );
}

function AddAccountForm({ bucket, people }: { bucket: Bucket; people: readonly Person[] }) {
  return (
    <form action={addAccount} className="mt-3 grid gap-3 rounded-lg bg-sunken/60 p-4 sm:grid-cols-2">
      <input type="hidden" name="bucket" value={bucket} />
      <Field label="שם">
        <input name="name" required maxLength={60} className="w-full rounded-md bg-surface px-3 py-2" />
      </Field>
      <Field label="מטבע">
        <select name="currency" defaultValue="ILS" className="w-full rounded-md bg-surface px-3 py-2">
          {CURRENCIES.map((currency) => (
            <option key={currency} value={currency}>
              {CURRENCY_LABELS[currency]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="אפיק">
        <select name="assetClass" required defaultValue="" className="w-full rounded-md bg-surface px-3 py-2">
          <option value="" disabled>
            בחירה…
          </option>
          {ASSET_CLASSES.map((assetClass) => (
            <option key={assetClass} value={assetClass}>
              {ASSET_CLASS_LABELS[assetClass]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="על שם" note="לא חובה — לחשבון של חברה אין">
        <select name="holderId" defaultValue="" className="w-full rounded-md bg-surface px-3 py-2">
          <option value="">—</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.displayName}
            </option>
          ))}
        </select>
      </Field>
      <Field label="הסכום הנוכחי">
        <input
          name="amount"
          required
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          className="tabular w-full rounded-md bg-surface px-3 py-2 text-left"
        />
      </Field>
      <div className="flex items-end">
        <button
          type="submit"
          className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
        >
          הוספה ל{BUCKET_LABELS[bucket]}
        </button>
      </div>
    </form>
  );
}

function Field({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-stone-700">{label}</span>
      {note === undefined ? null : <span className="block text-xs text-stone-500">{note}</span>}
      <span className="mt-1 block">{children}</span>
    </label>
  );
}

function SmallButton({ children }: { children: React.ReactNode }) {
  return (
    <button
      type="submit"
      className="rounded-md bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-700"
    >
      {children}
    </button>
  );
}

// --- notices -------------------------------------------------------------------

const ERROR_MESSAGES: Record<MapErrorCode, string> = {
  "bad-account": "פרטי החשבון אינם תקינים.",
  "bad-amount": "הסכום אינו תקין.",
  "duplicate-name": "השם הזה כבר תפוס.",
  "unknown-account": "החשבון אינו קיים.",
  refused: "הפעולה נדחתה.",
  failed: "הפעולה נכשלה.",
};

const DONE_MESSAGES: Record<string, string> = {
  added: "נוסף חשבון",
  renamed: "השם עודכן",
  "asset-class": "האפיק עודכן",
  closed: "החשבון נסגר — ההיסטוריה שלו נשמרת",
};

function Notices({ error, detail, done }: { error?: string; detail?: string; done?: string }) {
  if (error !== undefined && error in ERROR_MESSAGES) {
    return (
      <div className="rounded-lg bg-red-50 p-4" role="alert">
        <p className="font-medium text-red-900">{ERROR_MESSAGES[error as MapErrorCode]}</p>
        {detail === undefined ? null : (
          <p className="mt-1 text-sm text-red-800">
            <bdi>{detail}</bdi>
          </p>
        )}
      </div>
    );
  }
  if (done === undefined) return null;
  const separator = done.indexOf(":");
  const verb = separator < 0 ? done : done.slice(0, separator);
  const name = separator < 0 ? "" : done.slice(separator + 1);
  return (
    <div className="rounded-lg bg-emerald-50 p-4" role="status">
      <p className="font-medium text-emerald-900">
        {DONE_MESSAGES[verb] ?? "נשמר"}
        {name.length === 0 ? null : (
          <>
            : <bdi>{name}</bdi>
          </>
        )}
      </p>
    </div>
  );
}
