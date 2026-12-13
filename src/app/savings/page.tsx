import type { Route } from "next";
import Link from "next/link";

import { AppHeader } from "@/components/app-header";
import { EarmarkBar } from "@/components/earmark-bar";
import { Toaster } from "@/components/toast";
import { loadCategories } from "@/db/categories";
import { DatabaseNotConfiguredError } from "@/db/client";
import { loadLedger } from "@/db/ledger";
import { type Person, findPersonByEmail } from "@/db/people";
import { loadFundingSources, loadPlannedProjects } from "@/db/planned-projects";
import { loadProjects } from "@/db/projects";
import { loadDeposits, loadSavingsMovements, loadSavingsPlans, loadSourceAccountId } from "@/db/savings";
import { loadHouseholdSettings } from "@/db/settings";
import { loadBalanceUpdates, loadMapAccounts, loadMapPositions, loadPositionBalances } from "@/db/where-is-the-money";
import { HOUSEHOLD_SCOPE, availableToMove } from "@/domain/ledger/ledger-analytics";
import { type Money, format, isNegative, isZero, negate, toDecimalString } from "@/domain/money/money";
import { plannedEarmarkName, projectEarmarksOf } from "@/domain/projects/planned-project";
import { type RecordedDeposit, canUndo, sourceAfter } from "@/domain/savings/deposit";
import { type EarmarkedFund, earmarkedFunds } from "@/domain/savings/earmarks";
import {
  type MovementKind,
  type PlanCard,
  type SavingsMovement,
  type SavingsPlan,
  isArchived,
  planCard,
  splitByAccount,
} from "@/domain/savings/savings-plan";
import { type MonthRow, type TheMonth, readTheMonth } from "@/domain/savings/the-month";
import { type CalendarDate, dateOf, formatDate, monthContaining } from "@/domain/time/calendar-date";
import { formatMonth, monthKey } from "@/domain/time/calendar-month";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { positionsOf } from "@/domain/where-is-the-money/position";
import { requireHouseholdEmail } from "@/session";

import { loadPlanningRate } from "../projects/planned/load";

import {
  assignFreeAction,
  confirmDeposits,
  setSourceAccount,
  undoDepositAction,
  updateSourceBalance,
} from "./actions";
import { BrokerageFields } from "./brokerage-row";
import { planAccounts, sourceCandidates } from "./eligible";
import { type FundOption, type PlanView, NewPlanButton, PlanActions } from "./plan-dialogs";
import {
  Figure,
  Notices,
  PlanFigures,
  PrimaryButton,
  SecondaryButton,
  SplitLine,
  StatusTag,
  shekels,
} from "./parts";

// Reads a live database on every request; nothing here is prerendered at build.
export const dynamic = "force-dynamic";

type Loaded =
  | {
      kind: "ok";
      person: Person;
      today: CalendarDate;
      month: TheMonth;
      movements: readonly SavingsMovement[];
      plans: readonly { plan: SavingsPlan; card: PlanCard; view: PlanView; funds: readonly FundOption[] }[];
      archived: readonly { plan: SavingsPlan; card: PlanCard; view: PlanView; funds: readonly FundOption[] }[];
      offered: readonly FundOption[];
      funds: readonly EarmarkedFund[];
      accountNames: ReadonlyMap<string, string>;
      planNames: ReadonlyMap<string, string>;
      sources: readonly MapAccount[];
    }
  | { kind: "unavailable"; reason: string };

async function loadPage(email: string): Promise<Loaded> {
  try {
    const person = await findPersonByEmail(email);
    if (person === null) {
      return { kind: "unavailable", reason: `הכתובת ${email} אינה משויכת לאף אדם בטבלת people.` };
    }
    const today = dateOf(new Date());
    const [
      accounts,
      updates,
      positions,
      positionUpdates,
      projects,
      settings,
      plans,
      movements,
      deposits,
      sourceAccountId,
      ledger,
      categories,
      plannedProjects,
      fundingSources,
      rate,
    ] = await Promise.all([
        loadMapAccounts(),
        loadBalanceUpdates(),
        loadMapPositions(),
        loadPositionBalances(),
        loadProjects(),
        loadHouseholdSettings(),
        loadSavingsPlans(),
        loadSavingsMovements(),
        loadDeposits(),
        loadSourceAccountId(),
        loadLedger(),
        loadCategories(),
        loadPlannedProjects(),
        loadFundingSources(),
        loadPlanningRate(),
      ]);

    const context = { accounts, positions, projects, rsuAccountId: settings.rsuAccountId, sourceAccountId };
    const reading = readTheMonth({
      today,
      plans,
      deposits,
      movements,
      accounts,
      sourceAccountId,
      updates,
      positions: { positions, updates: positionUpdates },
      ledger: availableToMove(ledger, categories, HOUSEHOLD_SCOPE, monthContaining(today), "ILS"),
    });

    const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? "—";
    const fundOption = (account: MapAccount): FundOption => ({
      id: account.id,
      name: account.name,
      brokerage: positionsOf(positions, account.id).length > 0,
    });
    const offered = planAccounts(context).map(fundOption);
    const shown = (plan: SavingsPlan) => {
      const card = planCard(plan, movements, today);
      // A plan's own funds stay choosable in its edit even if no longer offered for a new plan.
      const own = plan.accountIds.flatMap((id) => accounts.filter((account) => account.id === id)).map(fundOption);
      const funds = [...own, ...offered.filter((option) => !plan.accountIds.includes(option.id))];
      // A plan linked to a Project pays into it; one still saving for a Planned Project does not.
      const made = plan.projectId === null ? null : (projects.find((candidate) => candidate.id === plan.projectId) ?? null);
      const planned = plannedProjects.find((candidate) => candidate.id === plan.plannedProjectId) ?? null;
      const link =
        made !== null
          ? { id: made.id, name: made.name, href: `/projects/${made.id}` }
          : planned !== null
            ? { id: planned.id, name: planned.name, href: `/projects/planned/${planned.id}` }
            : null;
      const paysInto =
        made === null ? null : { name: made.name, currency: made.currency === "USD" ? ("USD" as const) : ("ILS" as const), rate: rate === null ? "" : String(rate.rate.rate) };
      return { plan, card, view: planView(plan, card, movements, accountName, link, paysInto), funds };
    };

    return {
      kind: "ok",
      person,
      today,
      month: reading,
      movements,
      plans: plans.filter((plan) => !isArchived(plan)).map(shown),
      archived: plans.filter(isArchived).map(shown),
      offered,
      funds: earmarkedFunds({
        accounts,
        updates,
        positions: { positions, updates: positionUpdates },
        plans,
        movements,
        projectEarmarks: projectEarmarksOf(fundingSources),
        today,
      }),
      accountNames: new Map(accounts.map((account) => [account.id, account.name])),
      // An Earmark's owner: a plan, or a Planned Project drawing from the fund.
      planNames: new Map([
        ...plans.map((plan): [string, string] => [plan.id, plan.name]),
        ...plannedProjects.map((project): [string, string] => [project.id, plannedEarmarkName(project.name)]),
      ]),
      sources: sourceCandidates(context),
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { kind: "unavailable", reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    }
    return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

export default async function SavingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; detail?: string; done?: string }>;
}) {
  const email = await requireHouseholdEmail();
  const [loaded, params] = await Promise.all([loadPage(email), searchParams]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <AppHeader
        email={email}
        person={loaded.kind === "ok" ? loaded.person : null}
        title="חסכונות"
        subtitle="תוכניות חיסכון וההפקדות של החודש"
      />

      <main className="mt-6 space-y-6 sm:mt-8">
        <Notices {...params} />
        {loaded.kind === "unavailable" ? (
          <section className="rounded-card bg-amber-50 p-5">
            <p className="font-medium text-amber-900">לא ניתן לקרוא את החסכונות</p>
            <p className="mt-1 text-sm text-amber-800">{loaded.reason}</p>
          </section>
        ) : (
          <>
            {loaded.month.source === null ? (
              <ChooseSource accounts={loaded.sources} />
            ) : (
              <MonthSection month={loaded.month} today={loaded.today} movements={loaded.movements} />
            )}
            <PlansSection
              plans={loaded.plans}
              accountNames={loaded.accountNames}
              offered={loaded.offered}
              thisMonth={monthKey(monthContaining(loaded.today))}
            />
            <FundsSection funds={loaded.funds} plans={loaded.plans.map(({ plan }) => plan)} planNames={loaded.planNames} />
            <ArchiveSection plans={loaded.archived} />
          </>
        )}
      </main>
      <Toaster />
    </div>
  );
}

// --- the עו"ש, chosen once ---------------------------------------------------------

function ChooseSource({ accounts }: { accounts: readonly MapAccount[] }) {
  return (
    <section className="rounded-card bg-surface shadow-card p-5 sm:p-6">
      <h2 className="text-[13px] font-medium text-stone-500">מאיזה עו״ש יוצאות ההפקדות</h2>
      {accounts.length === 0 ? (
        <p className="mt-2 text-sm text-stone-600">אין חשבון שקלי בקבוצת נזילות במיפוי.</p>
      ) : (
        <form action={setSourceAccount} className="mt-3 flex flex-wrap items-center gap-2">
          <select name="accountId" className="rounded-md border border-stone-300 px-2 py-1.5 text-sm" aria-label="העו״ש">
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
          <PrimaryButton>שמירה</PrimaryButton>
        </form>
      )}
    </section>
  );
}

// --- החודש -------------------------------------------------------------------------

function MonthSection({
  month,
  today,
  movements,
}: {
  month: TheMonth;
  today: CalendarDate;
  movements: readonly SavingsMovement[];
}) {
  const source = month.source;
  if (source === null) return null;
  const ready = source.updatedThisMonth;
  const pending = month.rows.filter((row) => row.deposits.length === 0 && row.status === "active");

  return (
    <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby="month-heading">
      <h2 id="month-heading" className="text-[13px] font-medium text-stone-500">
        החודש · {formatMonth(month.month)}
      </h2>

      <dl className="mt-3 grid grid-cols-3 gap-3">
        <Figure label="נחסך לפי המאזן">
          {month.saving.kind === "complete" ? (
            <bdi>{shekels(month.saving.amount)}</bdi>
          ) : (
            <span className="text-sm font-normal text-stone-500">המאזן עוד לא מלא</span>
          )}
        </Figure>
        <Figure label="מתוכנן">
          <bdi>{shekels(month.planned)}</bdi>
        </Figure>
        {month.leftInSource !== null && isNegative(month.leftInSource) ? (
          // What is still to deposit is more than the עו"ש holds: say what is missing.
          <Figure label='חסר בעו"ש'>
            <bdi className="text-red-700">{shekels(negate(month.leftInSource))}</bdi>
          </Figure>
        ) : (
          <Figure label='נשאר בעו"ש'>
            {month.leftInSource === null ? <span className="text-stone-400">—</span> : <bdi>{shekels(month.leftInSource)}</bdi>}
          </Figure>
        )}
      </dl>

      <ol className="mt-5 space-y-4">
        <li className="rounded-lg bg-sunken p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-stone-900">
              <span className="text-stone-400">1 · </span>
              <bdi>{source.account.name}</bdi>
            </p>
            <p className="tabular text-sm text-stone-600">
              {source.balance === null ? "—" : <bdi>{format(source.balance.amount)}</bdi>}
              {source.balance === null ? null : (
                <span className={`mr-2 text-xs ${ready ? "text-emerald-700" : "text-amber-700"}`}>
                  {ready ? "✓ " : ""}
                  {formatDate(source.balance.on)}
                </span>
              )}
            </p>
          </div>
          <form action={updateSourceBalance} className="mt-2 flex flex-wrap items-center gap-2">
            <input
              name="amount"
              inputMode="decimal"
              required
              aria-label='יתרת העו"ש היום'
              placeholder="יתרה היום"
              className="tabular w-40 rounded-md border border-stone-300 px-2 py-1.5 text-left text-sm"
            />
            {ready ? <SecondaryButton>עדכון</SecondaryButton> : <PrimaryButton>עדכון</PrimaryButton>}
          </form>
        </li>

        <li className="rounded-lg bg-sunken p-4">
          <p className="text-sm font-medium text-stone-900">
            <span className="text-stone-400">2 · </span>הפקדות
          </p>
          {month.rows.length === 0 ? (
            <p className="mt-2 text-sm text-stone-500">אין תוכניות פעילות.</p>
          ) : (
            <form action={confirmDeposits} className="mt-2">
              {/* The form's default button, disabled: Enter in an amount field submits
                  nothing, rather than confirming — or undoing — whichever row is first. */}
              <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />
              {ready ? null : (
                <p className="mb-2 text-sm font-medium text-amber-800" role="status">
                  עדכן קודם את העו״ש
                </p>
              )}
              <fieldset disabled={!ready} className="space-y-2 disabled:opacity-60">
                {month.rows.map((row) => (
                  <DepositRow key={row.plan.id} row={row} today={today} ready={ready} movements={movements} />
                ))}
              </fieldset>
              {pending.length > 1 && ready ? (
                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    name="confirm"
                    value="all"
                    className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
                  >
                    אשר הכל
                  </button>
                </div>
              ) : null}
            </form>
          )}
        </li>
      </ol>
    </section>
  );
}

function DepositRow({
  row,
  today,
  ready,
  movements,
}: {
  row: MonthRow;
  today: CalendarDate;
  ready: boolean;
  movements: readonly SavingsMovement[];
}) {
  const confirmed = row.deposits.length > 0;
  return (
    <div className="rounded-md bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          <span className="font-medium text-stone-900">
            <bdi>{row.plan.name}</bdi>
          </span>
          {row.funds.length > 0 && !confirmed ? null : (
            <span className="mr-2 text-xs text-stone-500">
              <bdi>{row.account?.name ?? "—"}</bdi>
            </span>
          )}
          {row.status === "completed" ? <span className="mr-2 text-xs font-medium text-emerald-700">הושלם</span> : null}
        </p>
        {confirmed ? null : row.brokerage ? null : (
          <div className="flex items-center gap-2">
            {row.funds.length > 0 ? (
              <select
                name={`account:${row.plan.id}`}
                defaultValue={row.account?.id}
                aria-label={`הקרן של ${row.plan.name}`}
                className="rounded-md border border-stone-300 px-1.5 py-1 text-xs"
              >
                {row.funds.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              name={`amount:${row.plan.id}`}
              inputMode="decimal"
              defaultValue={row.defaultAmount === null ? "" : toDecimalString(row.defaultAmount)}
              placeholder="סכום"
              aria-label={`הפקדה ל${row.plan.name}`}
              className="tabular w-32 rounded-md border border-stone-300 px-2 py-1 text-left text-sm disabled:bg-stone-100"
            />
            <RowButton planId={row.plan.id} />
          </div>
        )}
      </div>

      {confirmed ? (
        <ul className="mt-1 space-y-1">
          {row.deposits.map((deposit) => (
            <ConfirmedDeposit key={deposit.movement.id} deposit={deposit} today={today} movements={movements} />
          ))}
        </ul>
      ) : row.brokerage ? (
        <>
          <BrokerageFields
            planId={row.plan.id}
            monthly={row.plan.monthly?.minorUnits ?? null}
            disabled={!ready}
            positions={row.positions.map((field) => ({
              id: field.position.id,
              name: field.position.name,
              balance: field.balance === null ? null : shekels(field.balance),
              hint: field.lastMonth === null ? null : toDecimalString(field.lastMonth),
            }))}
          />
          <div className="mt-2 flex justify-end">
            <RowButton planId={row.plan.id} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function ConfirmedDeposit({
  deposit,
  today,
  movements,
}: {
  deposit: RecordedDeposit;
  today: CalendarDate;
  movements: readonly SavingsMovement[];
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="tabular text-emerald-800">
        ✓ <bdi className="font-medium">{format(deposit.movement.amount)}</bdi>
        <span className="mr-3 text-stone-500">
          עו״ש <bdi>{shekels(deposit.sourceBefore)}</bdi> ← <bdi>{shekels(sourceAfter(deposit))}</bdi>
        </span>
      </span>
      {canUndo(deposit, today, movements) ? (
        <button
          type="submit"
          formAction={undoDepositAction.bind(null, deposit.movement.id)}
          formNoValidate
          className="rounded-md px-2 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-900/5 hover:text-stone-900"
        >
          ביטול
        </button>
      ) : null}
    </li>
  );
}

function RowButton({ planId }: { planId: string }) {
  return (
    <button
      type="submit"
      name="confirm"
      value={planId}
      className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 hover:bg-stone-50"
    >
      אישור
    </button>
  );
}

// --- plans ---------------------------------------------------------------------------

const KIND_LABELS: Record<MovementKind, string> = {
  deposit: "הפקדה",
  withdrawal: "משיכה",
  assignment: "שיוך מהפנוי",
  release: "שוחרר לפנוי",
  opening: "כבר נחסך",
};

/** A figure as a field shows it: "5000", not "5000.00". */
function plain(amount: Money): string {
  return toDecimalString(amount).replace(/\.0+$/, "");
}

/** What a plan's dialogs need, as plain strings: they run in the browser. */
function planView(
  plan: SavingsPlan,
  card: PlanCard,
  movements: readonly SavingsMovement[],
  accountName: (id: string) => string,
  project: PlanView["project"],
  paysInto: PlanView["paysInto"],
): PlanView {
  return {
    id: plan.id,
    name: plan.name,
    project,
    paysInto,
    monthly: plan.monthly === null ? "" : plain(plan.monthly),
    target: plan.target === null ? "" : plain(plan.target),
    months: plan.months === null ? "" : String(plan.months),
    accountIds: plan.accountIds,
    defaultAccountId: plan.defaultAccountId,
    status: card.status,
    holdings: splitByAccount(plan, movements)
      .filter((share) => !isNegative(share.amount))
      .map((share) => ({ accountId: share.accountId, amount: plain(share.amount) })),
    saved: toDecimalString(card.saved),
    // Stored oldest first, so reversed is newest first, same-day movements included.
    history: movements
      .filter((movement) => movement.planId === plan.id)
      .reverse()
      .map((movement) => ({
        id: movement.id,
        date: formatDate(movement.on),
        kind: KIND_LABELS[movement.kind],
        account: accountName(movement.accountId),
        amount: shekels(movement.amount),
      })),
    archivedOn: plan.archivedOn === null ? null : formatDate(plan.archivedOn),
  };
}

function PlansSection({
  plans,
  accountNames,
  offered,
  thisMonth,
}: {
  plans: readonly { plan: SavingsPlan; card: PlanCard; view: PlanView; funds: readonly FundOption[] }[];
  accountNames: ReadonlyMap<string, string>;
  offered: readonly FundOption[];
  thisMonth: string;
}) {
  return (
    <section aria-labelledby="plans-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="plans-heading" className="text-[13px] font-medium text-stone-500">
          תוכניות
        </h2>
        <NewPlanButton funds={offered} thisMonth={thisMonth} />
      </div>
      {plans.length === 0 ? (
        <p className="mt-3 rounded-card bg-surface p-5 text-sm text-stone-500 shadow-card">
          {offered.length === 0 ? "אין חשבון שקלי פתוח במיפוי להפקיד אליו." : "עוד אין תוכניות. תוכנית היא סכום שחוסכים בשבילו: רכב, קרן חירום, חופשה."}
        </p>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {plans.map(({ plan, card, view, funds }) => (
            <li key={plan.id} className="flex flex-col rounded-card bg-surface p-4 shadow-card" data-plan={plan.id} data-status={card.status}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
                  <bdi>{plan.name}</bdi>
                  <StatusTag card={card} />
                  {view.project === null ? null : <ProjectTag project={view.project} />}
                </p>
                {plan.monthly === null ? null : (
                  <p className="tabular shrink-0 text-xs text-stone-500">
                    <bdi>{shekels(plan.monthly)}</bdi> לחודש
                  </p>
                )}
              </div>
              <PlanFigures card={card} />
              <SplitLine card={card} accountName={(id) => accountNames.get(id) ?? "—"} />
              <div className="mt-auto flex justify-end pt-2">
                <PlanActions plan={view} funds={funds} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "פרויקט": the plan saves for a project, and its money leaves only through it. */
function ProjectTag({ project }: { project: NonNullable<PlanView["project"]> }) {
  return (
    <Link
      href={project.href as Route}
      title={`חוסכת ל${project.name}`}
      data-project-tag={project.id}
      className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 ring-1 ring-sky-700/15 hover:bg-sky-100"
    >
      פרויקט
    </Link>
  );
}

// --- לפי קרן ------------------------------------------------------------------------

function FundsSection({
  funds,
  plans,
  planNames,
}: {
  funds: readonly EarmarkedFund[];
  plans: readonly SavingsPlan[];
  planNames: ReadonlyMap<string, string>;
}) {
  if (funds.length === 0) return null;
  return (
    <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby="funds-heading">
      <h2 id="funds-heading" className="text-[13px] font-medium text-stone-500">
        לפי קרן
      </h2>
      <ul className="mt-3 space-y-4">
        {funds.map(({ account, breakdown }) => {
          const takers = plans.filter((plan) => plan.accountIds.includes(account.id));
          return (
            <li key={account.id} data-fund={account.id}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-stone-900">
                  <bdi>{account.name}</bdi>
                </p>
                <bdi className="tabular text-sm font-semibold text-stone-900">{shekels(breakdown.balance)}</bdi>
              </div>
              <div className="mt-1.5">
                <EarmarkBar breakdown={breakdown} names={planNames} label={account.name} />
              </div>
              {isZero(breakdown.free) || takers.length === 0 ? null : (
                <form
                  action={assignFreeAction.bind(null, account.id)}
                  className="mt-2.5 rounded-lg bg-sunken p-3 text-xs"
                  data-assign={account.id}
                >
                  <p className="text-stone-600">
                    <bdi className="tabular font-medium text-stone-900">{shekels(breakdown.free)}</bdi> בקרן לא שייכים לאף תוכנית,
                    למשל ריבית ותשואה. שיוך מוסיף אותם לחיסכון של תוכנית; שום כסף לא זז.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-stone-500">לשייך</span>
                    <input
                      name="amount"
                      inputMode="decimal"
                      defaultValue={plain(breakdown.free)}
                      aria-label={`סכום לשיוך מ${account.name}`}
                      className="tabular h-8 w-28 rounded-lg border border-stone-200 bg-white px-2 text-left"
                    />
                    <span className="text-stone-500">ל</span>
                    <select name="planId" aria-label="תוכנית" className="h-8 rounded-lg border border-stone-200 bg-white px-1.5">
                      {takers.map((plan) => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="h-8 rounded-lg bg-white px-3 font-medium text-stone-800 ring-1 ring-stone-900/10 hover:bg-stone-50"
                    >
                      שיוך
                    </button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// --- the archive ---------------------------------------------------------------------

function ArchiveSection({
  plans,
}: {
  plans: readonly { plan: SavingsPlan; card: PlanCard; view: PlanView; funds: readonly FundOption[] }[];
}) {
  if (plans.length === 0) return null;
  return (
    <details className="rounded-card bg-surface shadow-card p-4" data-archive="true">
      <summary className="cursor-pointer text-sm font-medium text-stone-700">ארכיון · {plans.length}</summary>
      <ul className="mt-3 divide-y divide-stone-900/5 text-sm">
        {plans.map(({ plan, card, view, funds }) => (
          <li key={plan.id} className="flex items-center justify-between gap-2 py-2" data-plan={plan.id}>
            <span className="min-w-0">
              <bdi className="font-medium text-stone-800">{plan.name}</bdi>
              <span className="mr-2 text-xs text-stone-500">
                נמשכו <bdi className="tabular">{shekels(card.withdrawn)}</bdi>
                {plan.archivedOn === null ? null : ` · ${formatDate(plan.archivedOn)}`}
              </span>
            </span>
            <PlanActions plan={view} funds={funds} />
          </li>
        ))}
      </ul>
    </details>
  );
}
