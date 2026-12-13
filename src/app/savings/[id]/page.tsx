import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { DatabaseNotConfiguredError } from "@/db/client";
import { type Person, findPersonByEmail } from "@/db/people";
import { loadProjects } from "@/db/projects";
import { loadSavingsMovements, loadSavingsPlans, loadSourceAccountId } from "@/db/savings";
import { loadHouseholdSettings } from "@/db/settings";
import { loadMapAccounts, loadMapPositions } from "@/db/where-is-the-money";
import { type CalendarDate, dateOf, formatDate } from "@/domain/time/calendar-date";
import { toDecimalString } from "@/domain/money/money";
import {
  type MovementKind,
  type PlanCard,
  type SavingsMovement,
  type SavingsPlan,
  planCard,
} from "@/domain/savings/savings-plan";
import { type FundWithdrawal, withdrawalPrefill } from "@/domain/savings/withdrawal";
import type { MapAccount } from "@/domain/where-is-the-money/account";
import { positionsOf } from "@/domain/where-is-the-money/position";
import { requireHouseholdEmail } from "@/session";

import { extendPlan, updatePlan, withdrawAction } from "../actions";
import { planAccounts } from "../eligible";
import { Field, INPUT, Notices, PlanFigures, PrimaryButton, SecondaryButton, SplitLine, StatusTag, shekels } from "../parts";

// Reads a live database on every request; nothing here is prerendered at build.
export const dynamic = "force-dynamic";

type Loaded =
  | {
      kind: "ok";
      person: Person;
      today: CalendarDate;
      plan: SavingsPlan;
      card: PlanCard;
      history: readonly SavingsMovement[];
      prefill: readonly FundWithdrawal[];
      accounts: readonly MapAccount[];
      /** Accounts updated through Positions: a withdrawal releases them, never pays out of them. */
      brokerage: ReadonlySet<string>;
      /** What the plan may deposit into: its own Accounts, and any other offered. */
      choices: readonly MapAccount[];
    }
  | { kind: "missing" }
  | { kind: "unavailable"; reason: string };

async function loadPage(email: string, planId: string): Promise<Loaded> {
  try {
    const person = await findPersonByEmail(email);
    if (person === null) {
      return { kind: "unavailable", reason: `הכתובת ${email} אינה משויכת לאף אדם בטבלת people.` };
    }
    const today = dateOf(new Date());
    const [plans, movements, accounts, positions, projects, settings, sourceAccountId] = await Promise.all([
      loadSavingsPlans(),
      loadSavingsMovements(),
      loadMapAccounts(),
      loadMapPositions(),
      loadProjects(),
      loadHouseholdSettings(),
      loadSourceAccountId(),
    ]);
    const plan = plans.find((candidate) => candidate.id === planId);
    if (plan === undefined) return { kind: "missing" };
    const offered = planAccounts({ accounts, positions, projects, rsuAccountId: settings.rsuAccountId, sourceAccountId });
    const own = plan.accountIds.flatMap((id) => accounts.filter((account) => account.id === id));
    return {
      kind: "ok",
      person,
      today,
      plan,
      card: planCard(plan, movements, today),
      // Stored oldest first, so reversed is newest first, same-day movements included.
      history: movements.filter((movement) => movement.planId === plan.id).reverse(),
      prefill: withdrawalPrefill(plan, movements),
      accounts,
      brokerage: new Set(accounts.filter((account) => positionsOf(positions, account.id).length > 0).map((account) => account.id)),
      choices: [...own, ...offered.filter((account) => !plan.accountIds.includes(account.id))],
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { kind: "unavailable", reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    }
    return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

export default async function SavingsPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; detail?: string; done?: string }>;
}) {
  const email = await requireHouseholdEmail();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const loaded = await loadPage(email, decodeURIComponent(id));
  if (loaded.kind === "missing") notFound();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <AppHeader
        email={email}
        person={loaded.kind === "ok" ? loaded.person : null}
        title={loaded.kind === "ok" ? loaded.plan.name : "תוכנית חיסכון"}
        subtitle="תוכנית חיסכון"
      />
      <main className="mt-6 space-y-6 sm:mt-8">
        <Link href={"/savings" as Route} className="text-sm font-medium text-stone-600 hover:text-stone-900">
          → חסכונות
        </Link>
        <Notices {...query} />
        {loaded.kind === "unavailable" ? (
          <section className="rounded-card bg-amber-50 p-5">
            <p className="font-medium text-amber-900">לא ניתן לקרוא את התוכנית</p>
            <p className="mt-1 text-sm text-amber-800">{loaded.reason}</p>
          </section>
        ) : (
          <PlanBody loaded={loaded} />
        )}
      </main>
    </div>
  );
}

function PlanBody({ loaded }: { loaded: Extract<Loaded, { kind: "ok" }> }) {
  const { plan, card, accounts } = loaded;
  const accountName = (accountId: string) => accounts.find((account) => account.id === accountId)?.name ?? "—";
  const open = plan.archivedOn === null;

  return (
    <>
      <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" data-plan={plan.id} data-status={card.status}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <StatusTag card={card} />
          <p className="tabular text-xs text-stone-500">
            <bdi>{shekels(plan.monthly)}</bdi> לחודש
            {plan.archivedOn === null ? null : <> · נמשכה {formatDate(plan.archivedOn)}</>}
          </p>
        </div>
        <PlanFigures card={card} />
        <SplitLine card={card} accountName={accountName} />
        {card.status === "ended_short" ? (
          <form action={extendPlan.bind(null, plan.id)} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-stone-600">הארכה ב־</span>
            <input name="extra" inputMode="numeric" defaultValue="1" aria-label="חודשים נוספים" className="tabular w-14 rounded-md border border-stone-300 px-2 py-1 text-left" />
            <span className="text-stone-600">חודשים</span>
            <SecondaryButton>הארכה</SecondaryButton>
          </form>
        ) : null}
      </section>

      {open ? <WithdrawSection loaded={loaded} accountName={accountName} /> : null}
      <HistorySection history={loaded.history} accountName={accountName} />
      {open ? <EditSection plan={plan} choices={loaded.choices} /> : null}
    </>
  );
}

function WithdrawSection({
  loaded,
  accountName,
}: {
  loaded: Extract<Loaded, { kind: "ok" }>;
  accountName: (id: string) => string;
}) {
  const { plan, prefill, brokerage } = loaded;
  return (
    <section id="withdraw" className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby="withdraw-heading">
      <h2 id="withdraw-heading" className="text-[13px] font-medium text-stone-500">
        משיכה
      </h2>
      <form action={withdrawAction.bind(null, plan.id)} className="mt-3 space-y-2">
        {prefill.length === 0 ? <p className="text-sm text-stone-500">אין כסף בתוכנית. משיכה מעבירה אותה לארכיון.</p> : null}
        {prefill.map((share) => (
          <div key={share.accountId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              <bdi className="font-medium text-stone-900">{accountName(share.accountId)}</bdi>
              <span className="mr-2 text-xs text-stone-500">
                ייעוד <bdi className="tabular">{shekels(share.amount)}</bdi>
              </span>
            </span>
            {brokerage.has(share.accountId) ? (
              <span className="text-xs text-stone-500">נשאר בחשבון</span>
            ) : (
              <input
                name={`withdraw:${share.accountId}`}
                inputMode="decimal"
                defaultValue={toDecimalString(share.amount)}
                aria-label={`משיכה מ${accountName(share.accountId)}`}
                className="tabular w-32 rounded-md border border-stone-300 px-2 py-1 text-left"
              />
            )}
          </div>
        ))}
        <div className="flex justify-end pt-1">
          <PrimaryButton>משיכה</PrimaryButton>
        </div>
      </form>
    </section>
  );
}

const KIND_LABELS: Record<MovementKind, string> = {
  deposit: "הפקדה",
  withdrawal: "משיכה",
  assignment: "ייעוד פנוי",
  release: "שוחרר לפנוי",
  opening: "יתרת פתיחה",
};

function HistorySection({
  history,
  accountName,
}: {
  history: readonly SavingsMovement[];
  accountName: (id: string) => string;
}) {
  return (
    <section className="rounded-card bg-surface shadow-card p-5 sm:p-6" aria-labelledby="history-heading">
      <h2 id="history-heading" className="text-[13px] font-medium text-stone-500">
        היסטוריה
      </h2>
      {history.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">עוד לא הופקד דבר.</p>
      ) : (
        <table className="mt-2 w-full text-sm">
          <tbody className="divide-y divide-stone-900/5">
            {history.map((movement) => (
              <tr key={movement.id} data-movement={movement.kind}>
                <td className="tabular py-1.5 text-stone-500">{formatDate(movement.on)}</td>
                <td className="py-1.5">{KIND_LABELS[movement.kind]}</td>
                <td className="py-1.5 text-stone-600">
                  <bdi>{accountName(movement.accountId)}</bdi>
                </td>
                <td className="tabular py-1.5 text-left font-medium">
                  <bdi>{shekels(movement.amount)}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function EditSection({ plan, choices }: { plan: SavingsPlan; choices: readonly MapAccount[] }) {
  return (
    <details className="rounded-card bg-surface shadow-card p-4">
      <summary className="cursor-pointer text-sm font-medium text-stone-700">עריכה</summary>
      <form action={updatePlan.bind(null, plan.id)} className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="שם">
          <input name="name" required maxLength={60} defaultValue={plan.name} className="w-full rounded-md border border-stone-300 px-2 py-1.5 text-sm" />
        </Field>
        <Field label="סכום חודשי">
          <input name="monthly" required inputMode="decimal" defaultValue={toDecimalString(plan.monthly)} className={INPUT} />
        </Field>
        <Field label="יעד (רשות)">
          <input name="target" inputMode="decimal" defaultValue={plan.target === null ? "" : toDecimalString(plan.target)} className={INPUT} />
        </Field>
        <Field label="מספר חודשים (רשות)">
          <input name="months" inputMode="numeric" defaultValue={plan.months ?? ""} className={INPUT} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="text-xs text-stone-500">קרנות · ברירת מחדל</legend>
          <ul className="mt-1 space-y-1 text-sm">
            {choices.map((account) => (
              <li key={account.id} className="flex items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="accountIds" value={account.id} defaultChecked={plan.accountIds.includes(account.id)} />
                  <bdi>{account.name}</bdi>
                </label>
                <label className="flex items-center gap-1 text-xs text-stone-500">
                  <input type="radio" name="defaultAccountId" value={account.id} defaultChecked={plan.defaultAccountId === account.id} />
                  ברירת מחדל
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <div className="flex items-end justify-end sm:col-span-2">
          <PrimaryButton>שמירה</PrimaryButton>
        </div>
      </form>
    </details>
  );
}
