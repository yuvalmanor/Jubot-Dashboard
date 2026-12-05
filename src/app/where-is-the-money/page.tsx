import type { Route } from "next";
import Link from "next/link";

import { AppHeader } from "@/components/app-header";
import { DatabaseNotConfiguredError } from "@/db/client";
import type { DatedRate } from "@/db/money-settings";
import { type Person, findPersonByEmail, listPeople } from "@/db/people";
import { loadFundingLegs, loadProjectValuations, loadProjects } from "@/db/projects";
import { loadRsuRecords } from "@/db/rsu";
import { loadHouseholdSettings } from "@/db/settings";
import { type UsdRateReading, readUsdRate } from "@/db/usd-rate";
import {
  loadBalanceUpdates,
  loadMapAccounts,
  loadMapPositions,
  loadPositionBalances,
  loadProjectTotalCosts,
  loadStandingContributions,
  loadUsdRateHistory,
} from "@/db/where-is-the-money";
import {
  type Currency,
  type ExchangeRate,
  type Money,
  convert,
  format,
  isZero,
  ratio,
  toDecimalString,
} from "@/domain/money/money";
import {
  type FundingLeg,
  type Project,
  legInPotCurrency,
  legsOf,
  projectsInReadingOrder,
} from "@/domain/projects/projects";
import { formatSharePrice, readPosition } from "@/domain/rsu/rsu-position";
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
  type StandingContribution,
  agoLabel,
  balanceOn,
  positionBalanceOn,
  stalenessOf,
  standingContributionOn,
} from "@/domain/where-is-the-money/balance-history";
import {
  type ProjectLineReading,
  type RsuLines,
  accountsCarriedByLines,
  projectLine,
  rsuLines,
  typedAccounts,
  valuationSourceLabel,
} from "@/domain/where-is-the-money/line-sources";
import { type MapLine, type MapReading, mapView } from "@/domain/where-is-the-money/map-view";
import {
  type MapPosition,
  type PositionUpdate,
  positionsOf,
} from "@/domain/where-is-the-money/position";
import { rateOn } from "@/domain/where-is-the-money/rate-history";
import {
  type ReturnInput,
  accountReturnInput,
  orderedRange,
  projectReturnInput,
  returnsBetween,
  rsuContributionsBetween,
} from "@/domain/where-is-the-money/returns";
import {
  type CalendarDate,
  compareDates,
  dateOf,
  datesEqual,
  formatDate,
  tryParseDateKey,
} from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import { latestKnownPrice } from "../rsu/known-price";
import {
  type MapErrorCode,
  addAccount,
  addPosition,
  changeAssetClass,
  closeAccount,
  removePosition,
  renameAccount,
  setStandingContribution,
  updatePositionBalance,
  updateTotalCost,
} from "./actions";
import { BalanceEditor } from "./balance-editor";
import { type ReturnsSection, ReturnsView } from "./returns-view";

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
  from?: string | string[];
  to?: string | string[];
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function WhereIsTheMoneyPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const email = await requireHouseholdEmail();
  const params = await searchParams;
  const loaded = await loadPage(email, {
    from: tryParseDateKey(first(params.from)),
    to: tryParseDateKey(first(params.to)),
  });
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

interface PositionRow {
  readonly position: MapPosition;
  readonly amount: DatedBalance | null;
  readonly staleness: Staleness | null;
}

interface Row {
  readonly account: MapAccount;
  readonly balance: DatedBalance | null;
  readonly staleness: Staleness | null;
  /** Its Positions, when it is updated through them; empty otherwise. */
  readonly positions: readonly PositionRow[];
  /** A pension's standing monthly Contribution in force today. */
  readonly monthly: StandingContribution | null;
  /** The Contribution noted beside today's update, so typing over it again keeps it. */
  readonly todayContribution: Money | null;
}

interface RsuReading {
  readonly lines: RsuLines;
  /** Where the share price came from, in words. */
  readonly priceFrom: string;
}

type Loaded =
  | {
      kind: "ok";
      person: Person;
      people: readonly Person[];
      today: CalendarDate;
      rows: readonly Row[];
      projects: readonly ProjectLineReading[];
      legs: readonly FundingLeg[];
      /** The two RSU lines, or null when there is no RSU position or no price to read it at. */
      rsu: RsuReading | null;
      /** Why the RSU lines are missing, when there is a position to show. */
      rsuMissing: string | null;
      rate: UsdRateReading;
      reading: MapReading;
      /** Dollar lines left out of every figure because no rate is stored at all. */
      unconverted: readonly MapLine[];
      returns: ReturnsSection;
    }
  | { kind: "unavailable"; reason: string };

function positionRows(
  account: MapAccount,
  positions: readonly MapPosition[],
  updates: readonly PositionUpdate[],
  today: CalendarDate,
): PositionRow[] {
  return positionsOf(positions, account.id).map((position) => {
    const amount = positionBalanceOn(position, updates, today);
    return { position, amount, staleness: amount === null ? null : stalenessOf(amount.on, today) };
  });
}

async function loadPage(
  email: string,
  picked: { readonly from: CalendarDate | null; readonly to: CalendarDate | null },
): Promise<Loaded> {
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
    const [people, accounts, updates, positions, positionUpdates, projects, settings, rsuRecords, rate, standing] =
      await Promise.all([
        listPeople(),
        loadMapAccounts(),
        loadBalanceUpdates(),
        loadMapPositions(),
        loadPositionBalances(),
        loadProjects(),
        loadHouseholdSettings(),
        loadRsuRecords(),
        readUsdRate(now),
        loadStandingContributions(),
      ]);
    // Read after today's rate, which reading it may just have stored.
    const [legs, valuations, totalCosts, rates] = await Promise.all([
      loadFundingLegs(projects),
      loadProjectValuations(projects),
      loadProjectTotalCosts(projects),
      loadUsdRateHistory(),
    ]);

    // The Accounts a Project or the RSU position now carries step aside, so the
    // same money is not on the page twice.
    const carried = accountsCarriedByLines({ projects, rsuAccountId: settings.rsuAccountId });
    const history = { positions, updates: positionUpdates };
    const rows: Row[] = typedAccounts(accounts.filter(isListed), carried).map((account) => {
      const balance = balanceOn(account, updates, today, history);
      const typedToday = updates.find((update) => update.accountId === account.id && datesEqual(update.on, today));
      return {
        account,
        balance,
        staleness: balance === null ? null : stalenessOf(balance.on, today),
        positions: positionRows(account, positions, positionUpdates, today),
        monthly: account.bucket === "pension" ? standingContributionOn(account, standing, today) : null,
        todayContribution: typedToday?.contribution ?? null,
      };
    });

    const projectReadings = projectsInReadingOrder(projects).flatMap((project) => {
      const reading = projectLine({ project, totalCost: totalCosts.get(project.id) ?? null, valuations, on: today });
      return reading === null ? [] : [reading];
    });

    let rsu: RsuReading | null = null;
    let rsuMissing: string | null = null;
    if (rsuRecords.grants.length > 0) {
      const known = latestKnownPrice(rsuRecords);
      if (known === null) {
        rsuMissing = "אין עדיין מחיר מניה רשום בעמוד ה־RSU, ולכן שתי שורות ה־RSU אינן נספרות.";
      } else {
        const position = readPosition({ ...rsuRecords, asOf: today });
        rsu = { lines: rsuLines(position, known.price), priceFrom: known.from };
      }
    }

    const typedLines: MapLine[] = rows.flatMap((row) =>
      row.balance === null
        ? []
        : [
            {
              id: row.account.id,
              name: row.account.name,
              bucket: row.account.bucket,
              assetClass: row.account.assetClass,
              amount: row.balance.amount,
            },
          ],
    );
    const allLines: MapLine[] = [
      ...typedLines,
      ...projectReadings.flatMap((reading) => (reading.line === null ? [] : [reading.line])),
      ...(rsu === null ? [] : [rsu.lines.qualified, rsu.lines.unqualified]),
    ];
    const unconverted = rate.rate === null ? allLines.filter((line) => line.amount.currency !== "ILS") : [];
    const lines = allLines.filter((line) => !unconverted.includes(line));

    // --- תשואה, once two dates were picked ---
    const firstTyped = updates.reduce<CalendarDate | null>(
      (earliest, update) => (earliest === null || compareDates(update.on, earliest) < 0 ? update.on : earliest),
      null,
    );
    const range = orderedRange(picked.from ?? firstTyped ?? today, picked.to ?? today);
    let returns: ReturnsSection = { ...range, reading: null, rateFrom: null, rateTo: null, notes: [] };
    if (picked.from !== null && picked.to !== null) {
      const { from, to } = range;
      const returnLines: ReturnInput[] = [
        ...typedAccounts(accounts, carried).flatMap((account) => {
          const line = accountReturnInput(account, { updates, standing, positions: history }, from, to);
          return line === null ? [] : [line];
        }),
        ...projectsInReadingOrder(projects).flatMap((project) => {
          const line = projectReturnInput({
            project,
            totalCost: totalCosts.get(project.id) ?? null,
            valuations,
            from,
            to,
          });
          return line === null ? [] : [line];
        }),
      ];
      const rateFrom = rateOn(rates, from);
      const rateTo = rateOn(rates, to);
      const notes: string[] = [];
      if (rsu !== null) {
        // RSU is read for today only (ADR 0007): the RSU page keeps no value for a
        // past date, so there is nothing to measure its change from. Its vests and
        // sales are its Contributions, and are stated so they are not lost.
        const put = rsuContributionsBetween(rsuRecords, from, to, rsu.lines.price.currency);
        notes.push(
          `RSU אינו נכלל: לעמוד ה־RSU אין עדיין שווי לתאריך שעבר, ולכן אין ממה למדוד את השינוי. ` +
            `הבשלות פחות מכירות בטווח: ${format(put, { withMinorUnits: false })} — הן ייספרו כהפקדה, לא כתשואה.`,
        );
      }
      returns = {
        from,
        to,
        reading: returnsBetween({
          lines: returnLines,
          from,
          to,
          rateFrom: rateFrom?.rate ?? null,
          rateTo: rateTo?.rate ?? null,
        }),
        rateFrom,
        rateTo,
        notes,
      };
    }

    return {
      kind: "ok",
      person,
      people,
      today,
      rows,
      projects: projectReadings,
      legs,
      rsu,
      rsuMissing,
      rate,
      reading: mapView(lines, rate.rate),
      unconverted,
      returns,
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { kind: "unavailable", reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    }
    return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

// --- the page ----------------------------------------------------------------

function Dashboard({ loaded, withPension }: { loaded: Extract<Loaded, { kind: "ok" }>; withPension: boolean }) {
  const { reading, rows, rate, people, today, unconverted, projects, legs, rsu, rsuMissing } = loaded;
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
            {unconverted.map((line) => line.name).join(", ")}.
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
          arriving={
            bucket === "investments" ? (
              <>
                {projects.map((reading) => (
                  <ProjectLine
                    key={reading.project.id}
                    reading={reading}
                    legs={legsOf(legs, reading.project.id)}
                    inShekels={reading.line === null ? null : (inShekels.get(reading.line.id) ?? null)}
                    rate={rate.rate}
                  />
                ))}
                {rsu === null ? null : (
                  <>
                    <RsuLine line={rsu.lines.qualified} shares={rsu.lines.qualifiedShares} rsu={rsu} inShekels={inShekels} />
                    <RsuLine
                      line={rsu.lines.unqualified}
                      shares={rsu.lines.unqualifiedShares}
                      rsu={rsu}
                      inShekels={inShekels}
                    />
                  </>
                )}
              </>
            ) : null
          }
          arrivingNote={bucket === "investments" ? rsuMissing : null}
        />
      ))}

      <ReturnsView section={loaded.returns} pensionToggle={withPension} />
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
  arriving,
  arrivingNote,
}: {
  bucket: Bucket;
  subtotal: Money;
  rows: readonly Row[];
  inShekels: ReadonlyMap<string, Money>;
  holderName: (id: string | null) => string | null;
  people: readonly Person[];
  /** The lines nobody types — Projects and RSU — listed after the typed ones. */
  arriving: React.ReactNode;
  arrivingNote: string | null;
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

      {rows.length === 0 && arriving === null ? (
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
          {arriving}
        </ul>
      )}
      {arrivingNote === null ? null : (
        <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
          {arrivingNote}
        </p>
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
  const { account, balance, staleness, positions, monthly, todayContribution } = row;
  const stale = staleness?.stale ?? false;
  const throughPositions = positions.length > 0;
  const figure = (
    <bdi className="tabular text-lg font-semibold">{balance === null ? "—" : format(balance.amount)}</bdi>
  );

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
        {account.bucket === "pension" ? (
          <p className="text-xs text-stone-500" data-monthly={account.id}>
            {monthly === null || isZero(monthly.monthly) ? (
              "אין הפקדה חודשית"
            ) : (
              <>
                הפקדה חודשית <bdi className="tabular">{format(monthly.monthly, { withMinorUnits: false })}</bdi>
              </>
            )}
          </p>
        ) : null}
        {throughPositions ? (
          <details className="mt-1" data-positions={account.id}>
            <summary className="cursor-pointer text-xs font-medium text-stone-600 hover:text-stone-900">
              {positions.length === 1 ? "החזקה אחת" : `${positions.length} החזקות`}
            </summary>
            <PositionsPanel account={account} positions={positions} />
          </details>
        ) : null}
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-stone-500 hover:text-stone-900">ניהול</summary>
          <ManageAccount account={account} throughPositions={throughPositions} monthly={monthly} />
        </details>
      </div>

      <div className="text-end">
        {throughPositions ? (
          <div title="סכום ההחזקות — מתעדכן דרכן">
            {figure}
            <p className="text-[11px] text-stone-500">סכום ההחזקות</p>
          </div>
        ) : (
          <BalanceEditor
            accountId={account.id}
            label={account.name}
            defaultValue={balance === null ? "" : toDecimalString(balance.amount)}
            contribution={todayContribution === null ? "" : toDecimalString(todayContribution)}
          >
            {figure}
          </BalanceEditor>
        )}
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

function ManageAccount({
  account,
  throughPositions,
  monthly,
}: {
  account: MapAccount;
  throughPositions: boolean;
  monthly: StandingContribution | null;
}) {
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-sunken/60 p-3 text-sm">
      {account.bucket === "pension" ? <MonthlyContributionForm account={account} monthly={monthly} /> : null}

      {throughPositions ? null : (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-stone-700">+ החזקה</summary>
          <p className="mt-1 text-xs text-stone-500">
            מרגע שיש החזקות, היתרה היא סכומן ומתעדכנת דרכן. מזומן שלא הושקע הוא החזקה בשם &quot;מזומן&quot;.
          </p>
          <AddPositionForm account={account} />
        </details>
      )}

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

/**
 * A pension's standing monthly Contribution, changed from a date. The old amount
 * still reads before it, so a raise does not rewrite past returns.
 */
function MonthlyContributionForm({ account, monthly }: { account: MapAccount; monthly: StandingContribution | null }) {
  return (
    <form action={setStandingContribution} className="flex flex-wrap items-end gap-2" data-monthly-form={account.id}>
      <input type="hidden" name="accountId" value={account.id} />
      <label className="block">
        <span className="block text-xs text-stone-600">הפקדה חודשית</span>
        <input
          name="monthly"
          required
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          defaultValue={monthly === null ? "" : toDecimalString(monthly.monthly)}
          className="tabular mt-0.5 w-28 rounded-md bg-surface px-2 py-1 text-left"
        />
      </label>
      <label className="block">
        <span className="block text-xs text-stone-600">החל מ־</span>
        <input type="date" name="effectiveFrom" className="mt-0.5 rounded-md bg-surface px-2 py-1" />
      </label>
      <SmallButton>עדכון הפקדה</SmallButton>
      <span className="w-full text-xs text-stone-500">
        {monthly === null
          ? "נכנסת פעם בחודש, ביום בחודש של התאריך שממנו היא חלה לראשונה. בלי תאריך — מהיום."
          : `בתוקף מ־${formatDate(monthly.effectiveFrom)}. שינוי חל על ההפקדות מהתאריך שנבחר (בלי תאריך — מהיום); יום ההפקדה בחודש לא משתנה, ולפניו נשאר הסכום הקודם.`}
      </span>
    </form>
  );
}

// --- Positions ---------------------------------------------------------------------

function PositionsPanel({ account, positions }: { account: MapAccount; positions: readonly PositionRow[] }) {
  return (
    <div className="mt-2 rounded-lg bg-sunken/60 p-3 text-sm">
      <ul className="divide-y divide-stone-900/5">
        {positions.map(({ position, amount, staleness }) => (
          <li
            key={position.id}
            className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 ${
              staleness?.stale ? "opacity-50" : ""
            }`}
            data-position={position.id}
          >
            <div className="min-w-0">
              <p className="font-medium">
                <bdi>{position.name}</bdi>
                {position.securityId === null ? null : (
                  <span className="ms-2 text-xs font-normal text-stone-500" dir="ltr">
                    {position.securityId}
                  </span>
                )}
              </p>
              <p className="text-xs text-stone-500">
                {staleness === null ? "טרם הוקלד סכום" : `עודכן ${agoLabel(staleness.days)}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <BalanceEditor
                label={position.name}
                what="הסכום"
                action={updatePositionBalance}
                fields={{ positionId: position.id }}
                defaultValue={amount === null ? "" : toDecimalString(amount.amount)}
              >
                <bdi className="tabular font-semibold">{amount === null ? "—" : format(amount.amount)}</bdi>
              </BalanceEditor>
              <form action={removePosition}>
                <input type="hidden" name="positionId" value={position.id} />
                <button
                  type="submit"
                  aria-label={`הסרת ${position.name}`}
                  title="הסרה — הסכומים שהוקלדו לה בעבר נשמרים"
                  className="rounded-md px-1.5 py-0.5 text-xs text-red-700 hover:bg-red-50"
                >
                  הסרה
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-medium text-stone-700">+ החזקה</summary>
        <AddPositionForm account={account} />
      </details>
    </div>
  );
}

function AddPositionForm({ account }: { account: MapAccount }) {
  return (
    <form action={addPosition} className="mt-2 grid gap-2 sm:grid-cols-4">
      <input type="hidden" name="accountId" value={account.id} />
      <label className="block">
        <span className="block text-xs text-stone-600">שם</span>
        <input name="name" required maxLength={60} className="mt-0.5 w-full rounded-md bg-surface px-2 py-1" />
      </label>
      <label className="block">
        <span className="block text-xs text-stone-600">מספר נייר (לא חובה)</span>
        <input
          name="securityId"
          maxLength={30}
          dir="ltr"
          autoComplete="off"
          className="mt-0.5 w-full rounded-md bg-surface px-2 py-1 text-left"
        />
      </label>
      <label className="block">
        <span className="block text-xs text-stone-600">הסכום הנוכחי</span>
        <input
          name="amount"
          required
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          className="tabular mt-0.5 w-full rounded-md bg-surface px-2 py-1 text-left"
        />
      </label>
      <div className="flex items-end">
        <SmallButton>הוספת החזקה</SmallButton>
      </div>
    </form>
  );
}

// --- the lines nobody types ---------------------------------------------------------

function ShekelValue({ amount, inShekels }: { amount: Money; inShekels: Money | null }) {
  if (inShekels === null || amount.currency === "ILS") return null;
  return (
    <p className="text-sm text-stone-500">
      <span aria-hidden="true">≈ </span>
      <bdi className="tabular">{format(inShekels)}</bdi>
    </p>
  );
}

function ProjectLine({
  reading,
  legs,
  inShekels,
  rate,
}: {
  reading: ProjectLineReading;
  legs: readonly FundingLeg[];
  inShekels: Money | null;
  rate: ExchangeRate | null;
}) {
  const { project, line, figure, totalCost } = reading;
  const totalCostEditor = (children: React.ReactNode) => (
    <BalanceEditor
      label={project.name}
      what="העלות הכוללת"
      action={updateTotalCost}
      fields={{ projectId: project.id }}
      defaultValue={totalCost === null ? "" : toDecimalString(totalCost)}
    >
      {children}
    </BalanceEditor>
  );

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3" data-project={project.id}>
      <div className="min-w-0">
        <p className="font-medium">
          <bdi>{project.name}</bdi>
          <span className="ms-2 text-xs font-normal text-stone-500">פרוייקט</span>
        </p>
        <p className="text-xs text-stone-500">
          {ASSET_CLASS_LABELS.real_estate}
          {" · "}
          {figure.kind === "valuation" ? (
            <>
              עדכון שווי מיום {formatDate(figure.valuation.statedOn)} ·{" "}
              <bdi>{valuationSourceLabel(figure.valuation)}</bdi>
            </>
          ) : figure.kind === "total-cost" ? (
            "עלות כוללת"
          ) : (
            "טרם הוקלדה עלות כוללת — לא נספר בסכום"
          )}
        </p>
        <details className="mt-1" data-project-details={project.id}>
          <summary className="cursor-pointer text-xs font-medium text-stone-600 hover:text-stone-900">
            עלות ומימון
          </summary>
          <ProjectDetails project={project} totalCost={totalCost} legs={legs} rate={rate} editor={totalCostEditor} />
        </details>
      </div>

      <div className="text-end">
        {figure.kind === "valuation" ? (
          <bdi className="tabular text-lg font-semibold">{format((line as MapLine).amount)}</bdi>
        ) : (
          totalCostEditor(
            <bdi className="tabular text-lg font-semibold">{totalCost === null ? "—" : format(totalCost)}</bdi>,
          )
        )}
        {line === null ? null : <ShekelValue amount={line.amount} inShekels={inShekels} />}
      </div>
    </li>
  );
}

function ProjectDetails({
  project,
  totalCost,
  legs,
  rate,
  editor,
}: {
  project: Project;
  totalCost: Money | null;
  legs: readonly FundingLeg[];
  rate: ExchangeRate | null;
  editor: (children: React.ReactNode) => React.ReactNode;
}) {
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-sunken/60 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-stone-700">עלות כוללת</span>
        {editor(<bdi className="tabular font-semibold">{totalCost === null ? "—" : format(totalCost)}</bdi>)}
      </div>
      <div>
        <p className="text-xs font-medium text-stone-600">רגלי מימון</p>
        {legs.length === 0 ? (
          <p className="mt-1 text-xs text-stone-500">לא נרשמו רגלי מימון.</p>
        ) : (
          <ul className="mt-1 space-y-1.5">
            {legs.map((leg) => (
              <FundingLegLine key={leg.id} leg={leg} project={project} rate={rate} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * A converted-shekels leg is shown at its fixed shekel cost and what it became;
 * a dollars-from-the-start leg is shown in dollars, with what it is worth in
 * shekels today — it never was shekels, so it has no shekel cost.
 */
function FundingLegLine({ leg, project, rate }: { leg: FundingLeg; project: Project; rate: ExchangeRate | null }) {
  const inPot = legInPotCurrency(leg, project);
  const converted = leg.rate !== null;
  const todayInShekels =
    !converted && leg.amount.currency !== "ILS" && rate !== null && rate.from === leg.amount.currency
      ? convert(leg.amount, rate)
      : null;

  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4" data-leg={leg.id}>
      <span className="text-stone-700">
        <bdi>{leg.source}</bdi>
        <span className="ms-2 text-xs text-stone-500">{formatDate(leg.paidOn)}</span>
      </span>
      <span className="text-end">
        <bdi className="tabular font-medium">{format(inPot)}</bdi>
        {converted ? (
          <span className="block text-xs text-stone-500">
            מ־<bdi className="tabular">{format(leg.amount)}</bdi> בשער <bdi className="tabular">{leg.rate?.rate}</bdi>{" "}
            · עלות קבועה
          </span>
        ) : todayInShekels === null ? null : (
          <span className="block text-xs text-stone-500">
            <span aria-hidden="true">≈ </span>
            <bdi className="tabular">{format(todayInShekels)}</bdi> בשער היום
          </span>
        )}
      </span>
    </li>
  );
}

function RsuLine({
  line,
  shares,
  rsu,
  inShekels,
}: {
  line: MapLine;
  shares: number;
  rsu: RsuReading;
  inShekels: ReadonlyMap<string, Money>;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3" data-rsu={line.id}>
      <div className="min-w-0">
        <p className="font-medium">
          <bdi>{line.name}</bdi>
        </p>
        <p className="text-xs text-stone-500">
          {ASSET_CLASS_LABELS[line.assetClass]} · <bdi className="tabular">{shares.toLocaleString("he-IL")}</bdi> מניות
          לפי <bdi>{formatSharePrice(rsu.lines.price)}</bdi> למניה ({rsu.priceFrom}) ·{" "}
          <Link href={"/rsu" as Route} className="underline hover:text-stone-900">
            מעמוד ה־RSU
          </Link>
        </p>
      </div>
      <div className="text-end">
        <bdi className="tabular text-lg font-semibold">{format(line.amount)}</bdi>
        <ShekelValue amount={line.amount} inShekels={inShekels.get(line.id) ?? null} />
      </div>
    </li>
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
      {bucket === "pension" ? (
        <Field label="הפקדה חודשית" note="מהמשכורת, כל חודש — כדי שהתשואה לא תכלול אותה. לא חובה; אפשר גם אחר כך">
          <input
            name="monthly"
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            className="tabular w-full rounded-md bg-surface px-3 py-2 text-left"
          />
        </Field>
      ) : null}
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
  "position-added": "נוספה החזקה",
  "position-removed": "ההחזקה הוסרה — הסכומים שלה מהעבר נשמרים",
  monthly: "ההפקדה החודשית עודכנה",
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
