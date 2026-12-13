import { AppHeader } from "@/components/app-header";
import { loadCategories } from "@/db/categories";
import { DatabaseNotConfiguredError } from "@/db/client";
import { loadLedger } from "@/db/ledger";
import { type Person, findPersonByEmail } from "@/db/people";
import { loadProjects } from "@/db/projects";
import { loadDeposits, loadSavingsMovements, loadSavingsPlans, loadSourceAccountId } from "@/db/savings";
import { loadHouseholdSettings } from "@/db/settings";
import { loadBalanceUpdates, loadMapAccounts, loadMapPositions, loadPositionBalances } from "@/db/where-is-the-money";
import { HOUSEHOLD_SCOPE, availableToMove } from "@/domain/ledger/ledger-analytics";
import { type Money, format, isNegative, negate, toDecimalString } from "@/domain/money/money";
import { type RecordedDeposit, canUndo, sourceAfter } from "@/domain/savings/deposit";
import { type PlanCard, type SavingsPlan, isActivePlan, planCard } from "@/domain/savings/savings-plan";
import { type MonthRow, type TheMonth, readTheMonth } from "@/domain/savings/the-month";
import { type CalendarDate, dateOf, formatDate, monthContaining } from "@/domain/time/calendar-date";
import { type CalendarMonth, formatMonth } from "@/domain/time/calendar-month";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { requireHouseholdEmail } from "@/session";

import {
  type SavingsErrorCode,
  confirmDeposits,
  createPlan,
  setSourceAccount,
  undoDepositAction,
  updateSourceBalance,
} from "./actions";
import { BrokerageFields } from "./brokerage-row";
import { planAccounts, sourceCandidates } from "./eligible";

// Reads a live database on every request; nothing here is prerendered at build.
export const dynamic = "force-dynamic";

type Loaded =
  | {
      kind: "ok";
      person: Person;
      today: CalendarDate;
      month: TheMonth;
      plans: readonly { plan: SavingsPlan; card: PlanCard; account: MapAccount | null }[];
      sources: readonly MapAccount[];
      planAccounts: readonly MapAccount[];
    }
  | { kind: "unavailable"; reason: string };

async function loadPage(email: string): Promise<Loaded> {
  try {
    const person = await findPersonByEmail(email);
    if (person === null) {
      return { kind: "unavailable", reason: `הכתובת ${email} אינה משויכת לאף אדם בטבלת people.` };
    }
    const today = dateOf(new Date());
    const [accounts, updates, positions, positionUpdates, projects, settings, plans, movements, deposits, sourceAccountId, ledger, categories] =
      await Promise.all([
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
      ]);

    const context = { accounts, positions, projects, rsuAccountId: settings.rsuAccountId, sourceAccountId };
    const reading = readTheMonth({
      today,
      plans,
      deposits,
      accounts,
      sourceAccountId,
      updates,
      positions: { positions, updates: positionUpdates },
      ledger: availableToMove(ledger, categories, HOUSEHOLD_SCOPE, monthContaining(today), "ILS"),
    });

    return {
      kind: "ok",
      person,
      today,
      month: reading,
      plans: plans.filter(isActivePlan).map((plan) => ({
        plan,
        card: planCard(plan, movements, today),
        account: accounts.find((account) => account.id === plan.defaultAccountId) ?? null,
      })),
      sources: sourceCandidates(context),
      planAccounts: planAccounts(context),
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
              <MonthSection month={loaded.month} today={loaded.today} />
            )}
            <PlansSection plans={loaded.plans} />
            <NewPlan accounts={loaded.planAccounts} />
          </>
        )}
      </main>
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

function MonthSection({ month, today }: { month: TheMonth; today: CalendarDate }) {
  const source = month.source;
  if (source === null) return null;
  const ready = source.updatedThisMonth;
  const pending = month.rows.filter((row) => row.deposits.length === 0);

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
                  <DepositRow key={row.plan.id} row={row} today={today} ready={ready} />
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

function DepositRow({ row, today, ready }: { row: MonthRow; today: CalendarDate; ready: boolean }) {
  const confirmed = row.deposits.length > 0;
  return (
    <div className="rounded-md bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          <span className="font-medium text-stone-900">
            <bdi>{row.plan.name}</bdi>
          </span>
          <span className="mr-2 text-xs text-stone-500">
            <bdi>{row.account?.name ?? "—"}</bdi>
          </span>
        </p>
        {confirmed ? null : row.brokerage ? null : (
          <div className="flex items-center gap-2">
            <input
              name={`amount:${row.plan.id}`}
              inputMode="decimal"
              defaultValue={toDecimalString(row.defaultAmount)}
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
            <ConfirmedDeposit key={deposit.movement.id} deposit={deposit} today={today} />
          ))}
        </ul>
      ) : row.brokerage ? (
        <>
          <BrokerageFields
            planId={row.plan.id}
            monthly={row.plan.monthly.minorUnits}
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

function ConfirmedDeposit({ deposit, today }: { deposit: RecordedDeposit; today: CalendarDate }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="tabular text-emerald-800">
        ✓ <bdi className="font-medium">{format(deposit.movement.amount)}</bdi>
        <span className="mr-3 text-stone-500">
          עו״ש <bdi>{shekels(deposit.sourceBefore)}</bdi> ← <bdi>{shekels(sourceAfter(deposit))}</bdi>
        </span>
      </span>
      {canUndo(deposit, today) ? (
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

function PlansSection({ plans }: { plans: readonly { plan: SavingsPlan; card: PlanCard; account: MapAccount | null }[] }) {
  if (plans.length === 0) return null;
  return (
    <section aria-labelledby="plans-heading">
      <h2 id="plans-heading" className="text-[13px] font-medium text-stone-500">
        תוכניות
      </h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {plans.map(({ plan, card, account }) => (
          <li key={plan.id} className="rounded-card bg-surface shadow-card p-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-medium text-stone-900">
                <bdi>{plan.name}</bdi>
              </p>
              <p className="tabular text-xs text-stone-500">
                <bdi>{shekels(plan.monthly)}</bdi> לחודש
              </p>
            </div>
            <PlanFigures card={card} />
            <p className="mt-2 text-xs text-stone-500">
              <bdi>{account?.name ?? "—"}</bdi>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function monthLabel(card: PlanCard): string {
  return card.of === null ? `חודש ${card.month}` : `חודש ${card.month} מתוך ${card.of}`;
}

function shortMonth(month: CalendarMonth): string {
  return `${month.month}.${String(month.year % 100).padStart(2, "0")}`;
}

function PlanFigures({ card }: { card: PlanCard }) {
  if (card.kind === "target") {
    return (
      <div className="mt-2">
        <p className="tabular text-sm text-stone-700">
          <bdi className="text-lg font-semibold text-stone-900">{shekels(card.saved)}</bdi> /{" "}
          <bdi>{shekels(card.target)}</bdi>
          <span className="text-stone-500"> · {monthLabel(card)}</span>
        </p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100" role="img" aria-label={`${Math.round(card.progress * 100)}%`}>
          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${card.progress * 100}%` }} />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <p className="tabular text-sm text-stone-700">
        הופקדו <bdi className="text-lg font-semibold text-stone-900">{shekels(card.saved)}</bdi> מאז{" "}
        <bdi>{shortMonth(card.since)}</bdi>
        {card.of === null ? null : <span className="text-stone-500"> · {monthLabel(card)}</span>}
      </p>
      <Sparkline points={card.series.map((point) => point.total.minorUnits)} />
    </div>
  );
}

/** The small cumulative line under a plan without a target. */
function Sparkline({ points }: { points: readonly number[] }) {
  if (points.length < 2) return null;
  const width = 160;
  const height = 28;
  const max = Math.max(...points, 1);
  const step = width / (points.length - 1);
  const path = points.map((value, index) => `${index === 0 ? "M" : "L"}${(index * step).toFixed(1)},${(height - (value / max) * height).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-7 w-40" aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-emerald-600" />
    </svg>
  );
}

function NewPlan({ accounts }: { accounts: readonly MapAccount[] }) {
  return (
    <details className="rounded-card bg-surface shadow-card p-4">
      <summary className="cursor-pointer text-sm font-medium text-stone-700">+ תוכנית חדשה</summary>
      {accounts.length === 0 ? (
        <p className="mt-3 text-sm text-stone-500">אין חשבון שקלי פתוח במיפוי להפקיד אליו.</p>
      ) : (
        <form action={createPlan} className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="שם">
            <input name="name" required maxLength={60} className="w-full rounded-md border border-stone-300 px-2 py-1.5 text-sm" />
          </Field>
          <Field label="חשבון">
            <select name="accountId" className="w-full rounded-md border border-stone-300 px-2 py-1.5 text-sm">
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="סכום חודשי">
            <input name="monthly" required inputMode="decimal" className="tabular w-full rounded-md border border-stone-300 px-2 py-1.5 text-left text-sm" />
          </Field>
          <Field label="יעד (רשות)">
            <input name="target" inputMode="decimal" className="tabular w-full rounded-md border border-stone-300 px-2 py-1.5 text-left text-sm" />
          </Field>
          <Field label="מספר חודשים (רשות)">
            <input name="months" inputMode="numeric" className="tabular w-full rounded-md border border-stone-300 px-2 py-1.5 text-left text-sm" />
          </Field>
          <div className="flex items-end justify-end">
            <PrimaryButton>יצירה</PrimaryButton>
          </div>
        </form>
      )}
    </details>
  );
}

// --- pieces ----------------------------------------------------------------------------

function shekels(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="tabular mt-1 text-lg font-semibold text-stone-900">{children}</dd>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs text-stone-500">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function PrimaryButton({ children }: { children: React.ReactNode }) {
  return (
    <button type="submit" className="rounded-lg bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-700">
      {children}
    </button>
  );
}

function SecondaryButton({ children }: { children: React.ReactNode }) {
  return (
    <button
      type="submit"
      className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 hover:bg-stone-50"
    >
      {children}
    </button>
  );
}

const ERROR_MESSAGES: Record<SavingsErrorCode, string> = {
  "bad-plan": "פרטי התוכנית אינם תקינים.",
  "bad-amount": "הסכום אינו תקין.",
  refused: "הפעולה נדחתה.",
  failed: "הפעולה נכשלה.",
};

function Notices({ error, detail, done }: { error?: string; detail?: string; done?: string }) {
  if (error !== undefined && error in ERROR_MESSAGES) {
    return (
      <div className="rounded-lg bg-red-50 p-4" role="alert">
        <p className="font-medium text-red-900">{ERROR_MESSAGES[error as SavingsErrorCode]}</p>
        {detail === undefined ? null : (
          <p className="mt-1 text-sm text-red-800">
            <bdi>{detail}</bdi>
          </p>
        )}
      </div>
    );
  }
  if (done === undefined) return null;
  const [verb, rest = ""] = done.split(/:(.*)/s);
  const message =
    verb === "source"
      ? 'העו"ש נשמר'
      : verb === "source-balance"
        ? 'יתרת העו"ש עודכנה'
        : verb === "plan"
          ? `נוצרה תוכנית: ${rest}`
          : verb === "deposited"
            ? rest === "1"
              ? "ההפקדה נרשמה"
              : `נרשמו ${rest} הפקדות`
            : verb === "undone"
              ? "ההפקדה בוטלה"
              : "נשמר";
  return (
    <div className="rounded-lg bg-emerald-50 p-4" role="status">
      <p className="font-medium text-emerald-900">
        <bdi>{message}</bdi>
      </p>
    </div>
  );
}
