import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Toaster } from "@/components/toast";
import { DatabaseNotConfiguredError } from "@/db/client";
import { findPersonByEmail } from "@/db/people";
import { loadBalanceUpdates, loadMapPositions, loadPositionBalances } from "@/db/where-is-the-money";
import { type Money, isZero, toDecimalString } from "@/domain/money/money";
import {
  type FiguresIn,
  type FundingSource,
  type PlannedProjectReading,
  type PlanningRate,
  RSU_LINES,
  RSU_LINE_NAMES,
  type SourceReading,
  figuresIn,
  lineTaxBasisPoints,
  readPlannedProject,
} from "@/domain/projects/planned-project";
import { asPercent } from "@/domain/rsu/rsu-tax";
import { formatDate } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import { AddSourceButton, type FundOption, KIND_LABELS, PlannedProjectActions, type RsuOption, SourceActions, type SourceView } from "../dialogs";
import { fundAccounts, fundChoices, loadPlanning } from "../load";
import { FundingBar, SOURCE_HUES, ThreeFigures, sourceTitle, whole } from "../parts";

export const dynamic = "force-dynamic";

/**
 * A Planned Project: three figures, one bar by source, and the sources. Every
 * figure not in the Project's currency reads in it at today's שער יציג, and says so.
 */

const PERCENT = new Intl.NumberFormat("he-IL", { style: "percent", maximumFractionDigits: 2 });

function plain(amount: Money): string {
  return toDecimalString(amount).replace(/\.0+$/, "");
}

export default async function PlannedProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const email = await requireHouseholdEmail();
  const { id } = await params;
  const [person, loaded] = await Promise.all([findPersonByEmail(email), load(id)]);
  if (loaded === null) notFound();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <AppHeader
        email={email}
        person={person}
        title={loaded.kind === "ok" ? loaded.reading.project.name : "פרויקט בתכנון"}
        subtitle={loaded.kind === "ok" ? `פרויקט בתכנון · ${loaded.reading.project.currency}` : ""}
        back={{ href: "/projects" as Route, label: "פרויקטים ונכסים" }}
      />
      <main className="mt-6 space-y-6 sm:mt-8">
        {loaded.kind === "ok" ? <Body {...loaded} /> : <p className="rounded-card bg-surface p-6 text-stone-600 shadow-card">{loaded.reason}</p>}
      </main>
      <Toaster />
    </div>
  );
}

async function load(id: string) {
  try {
    const planning = await loadPlanning();
    const project = planning.plannedProjects.find((candidate) => candidate.id === id);
    if (project === undefined) return null;
    const reading = readPlannedProject({
      project,
      sources: planning.sources,
      plans: planning.plans,
      movements: planning.movements,
      taxRates: planning.taxRates,
      rate: planning.rate,
    });
    const [updates, positions, positionUpdates] = await Promise.all([loadBalanceUpdates(), loadMapPositions(), loadPositionBalances()]);
    const accounts = fundAccounts(planning.context);
    const choices = fundChoices({
      accounts,
      positions,
      balances: { updates, positions: { positions, updates: positionUpdates } },
      movements: planning.movements,
      sources: planning.sources,
      today: planning.today,
    });
    const names = {
      account: (accountId: string) => planning.context.accounts.find((account) => account.id === accountId)?.name ?? "—",
      plan: (planId: string) => planning.plans.find((plan) => plan.id === planId)?.name ?? "—",
    };
    const titles = new Map(reading.sources.map((source) => [source.source.id, sourceTitle(source.source, names)]));
    const funds: FundOption[] = choices.map((choice) => ({ id: choice.accountId, name: choice.name, free: `פנוי ${whole(choice.breakdown.free)}` }));
    const rsu: RsuOption[] = RSU_LINES.map((line) => ({
      line,
      name: RSU_LINE_NAMES[line],
      value: planning.rsu === null ? null : whole(planning.rsu[line]),
      tax: PERCENT.format(asPercent(lineTaxBasisPoints(line, planning.taxRates)) / 100),
    }));
    const shekels = figuresIn(reading, "ILS", planning.rate);
    return { kind: "ok" as const, reading, titles, funds, rsu, names, shekels, rate: shekels === null ? reading.rate : planning.rate };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return { kind: "unavailable" as const, reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    return { kind: "unavailable" as const, reason: error instanceof Error ? error.message : String(error) };
  }
}

function sourceView(source: FundingSource, reading: SourceReading, title: string): SourceView {
  const plan = reading.plan;
  return {
    id: source.id,
    kind: source.kind,
    title,
    amount: source.kind === "savings_plan" ? "" : plain(source.amount),
    currency: reading.amount.currency,
    accountId: source.kind === "fund_withdrawal" ? source.accountId : "",
    line: source.kind === "rsu_sale" ? source.line : "qualified",
    lender: source.kind === "loan" ? source.lender : "",
    note: source.kind === "other" ? (source.note ?? "") : "",
    monthly: plan?.monthly === null || plan === null ? "" : plain(plan.monthly),
    months: plan?.months === null || plan === null ? "" : String(plan.months),
  };
}

function Body({
  reading,
  titles,
  funds,
  rsu,
  shekels,
  rate,
}: {
  reading: PlannedProjectReading;
  titles: ReadonlyMap<string, string>;
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
  shekels: FiguresIn | null;
  /** The rate the page names: the one sources were converted at, or the one its shekels were read at. */
  rate: PlanningRate | null;
}) {
  const { project } = reading;
  const view = { id: project.id, name: project.name, currency: project.currency, required: plain(project.required) };
  return (
    <>
      <section className="rounded-card bg-surface p-5 shadow-card sm:p-6" aria-label="מימון">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <ThreeFigures reading={reading} shekels={shekels} />
          </div>
          <PlannedProjectActions project={view} />
        </div>
        <div className="mt-5">
          <FundingBar reading={reading} titles={titles} />
        </div>
        {rate === null ? null : (
          <p className="mt-3 text-xs text-stone-500" data-rate="true">
            לפי שער היום · {rate.name} <bdi className="tabular">{rate.rate.rate.toFixed(3)}</bdi> · {formatDate(rate.on)}
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-stone-900/5 pt-4">
          {isZero(reading.missing) ? null : (
            <span className="text-xs text-amber-800" data-create-warning="true">
              חסרים <bdi className="tabular font-medium">{whole(reading.missing)}</bdi>
            </span>
          )}
          <Link
            href={`/projects/planned/${project.id}/create` as Route}
            className="inline-flex h-9 items-center rounded-xl bg-stone-900 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-stone-800"
          >
            צור פרויקט
          </Link>
        </div>
        {reading.unconverted.length === 0 ? null : (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            אין שער יציג: {reading.unconverted.length} מקורות במטבע אחר לא נספרו.
          </p>
        )}
      </section>

      <section aria-labelledby="sources-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="sources-heading" className="text-[13px] font-medium text-stone-500">
            מקורות מימון
          </h2>
          <AddSourceButton projectId={project.id} funds={funds} rsu={rsu} projectCurrency={project.currency} />
        </div>
        {reading.sources.length === 0 ? (
          <p className="mt-3 rounded-card bg-surface p-5 text-sm text-stone-500 shadow-card">עוד אין מקורות.</p>
        ) : (
          <ul className="mt-3 divide-y divide-stone-900/5 rounded-card bg-surface shadow-card">
            {reading.sources.map((source, index) => (
              <SourceRow
                key={source.source.id}
                reading={source}
                title={titles.get(source.source.id) ?? ""}
                hue={SOURCE_HUES[index % SOURCE_HUES.length] ?? "#78716c"}
                projectId={project.id}
                projectCurrency={project.currency}
                funds={funds}
                rsu={rsu}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function SourceRow({
  reading,
  title,
  hue,
  projectId,
  projectCurrency,
  funds,
  rsu,
}: {
  reading: SourceReading;
  title: string;
  hue: string;
  projectId: string;
  projectCurrency: "ILS" | "USD";
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
}) {
  const { source } = reading;
  return (
    <li className="flex items-start gap-3 px-4 py-3.5" data-source={source.id} data-kind={source.kind}>
      <span aria-hidden="true" className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: hue }} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-sm font-medium text-stone-900">
            <bdi>{title}</bdi>
            <span className="mr-2 text-xs font-normal text-stone-400">{KIND_LABELS[source.kind]}</span>
          </p>
          <p className="tabular text-sm font-semibold text-stone-900" data-amount="own">
            <bdi>{whole(reading.net)}</bdi>
          </p>
        </div>
        <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-xs text-stone-500">
          <span>
            {reading.plan !== null && reading.saved !== null ? (
              <>
                נחסכו <bdi className="tabular font-medium text-stone-700">{whole(reading.saved)}</bdi> מתוך{" "}
                <bdi className="tabular">{whole(reading.amount)}</bdi>
                {reading.plan.monthly !== null && reading.plan.months !== null ? (
                  <>
                    {" "}
                    · <bdi className="tabular">{whole(reading.plan.monthly)}</bdi> × {reading.plan.months}
                  </>
                ) : null}{" "}
                ·{" "}
                <Link href={"/savings" as Route} className="underline decoration-stone-300 underline-offset-2 hover:text-stone-800">
                  בחסכונות
                </Link>
              </>
            ) : reading.tax !== null && reading.taxBasisPoints !== null ? (
              <>
                ברוטו <bdi className="tabular">{whole(reading.amount)}</bdi> · מס{" "}
                <bdi className="tabular">{PERCENT.format(asPercent(reading.taxBasisPoints) / 100)}</bdi>{" "}
                <bdi className="tabular">{whole(reading.tax)}</bdi>
              </>
            ) : null}
          </span>
          {reading.converted ? (
            <span data-amount="in-project">
              {reading.inProject === null ? (
                "אין שער"
              ) : (
                <>
                  <bdi className="tabular font-medium text-stone-700">{whole(reading.inProject)}</bdi> לפי שער היום
                </>
              )}
            </span>
          ) : null}
        </div>
      </div>
      <SourceActions
        projectId={projectId}
        source={sourceView(source, reading, title)}
        funds={funds}
        rsu={rsu}
        projectCurrency={projectCurrency}
      />
    </li>
  );
}
