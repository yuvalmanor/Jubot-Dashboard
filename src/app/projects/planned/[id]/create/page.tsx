import type { Route } from "next";
import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Toaster } from "@/components/toast";
import { DatabaseNotConfiguredError } from "@/db/client";
import { findPersonByEmail } from "@/db/people";
import { loadRsuRecords } from "@/db/rsu";
import { loadHouseholdSettings } from "@/db/settings";
import { loadBalanceUpdates, loadMapPositions, loadPositionBalances } from "@/db/where-is-the-money";
import { type Money, add, format, isZero, toDecimalString, zero } from "@/domain/money/money";
import { proposeRsuSale, readinessOf } from "@/domain/projects/create-project";
import { FUNDING_SOURCE_LABELS, readPlannedProject } from "@/domain/projects/planned-project";
import { sharePriceToDecimalString } from "@/domain/rsu/rsu-position";
import { dateKey } from "@/domain/time/calendar-date";
import { requireHouseholdEmail } from "@/session";

import { latestKnownPrice } from "../../../../rsu/known-price";
import { type CreateRow, CreateProjectForm } from "../../create-form";
import { loadPlanning } from "../../load";
import { sourceTitle, whole } from "../../parts";

export const dynamic = "force-dynamic";

/**
 * צור פרויקט: one confirmation screen, one row per source. A ready row is ticked
 * and prefilled with its amount and today's rate; a row that is not ready says why,
 * and a running plan stays linked to the Project it becomes.
 */

function plain(amount: Money): string {
  return toDecimalString(amount).replace(/\.0+$/, "");
}

export default async function CreateProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const email = await requireHouseholdEmail();
  const { id } = await params;
  const [person, loaded] = await Promise.all([findPersonByEmail(email), load(id)]);
  if (loaded === null) notFound();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <AppHeader
        email={email}
        person={person}
        title={loaded.kind === "ok" ? `צור פרויקט · ${loaded.name}` : "צור פרויקט"}
        subtitle={loaded.kind === "ok" ? loaded.currency : ""}
        back={{ href: `/projects/planned/${id}` as Route, label: loaded.kind === "ok" ? loaded.name : "פרויקט בתכנון" }}
      />
      <main className="mt-6 space-y-4 sm:mt-8">
        {loaded.kind === "ok" ? (
          <>
            {loaded.missing === null ? null : (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" data-missing="true">
                חסרים <bdi className="tabular font-semibold">{loaded.missing}</bdi>
              </p>
            )}
            <CreateProjectForm plannedId={id} rows={loaded.rows} today={loaded.today} currency={loaded.currency} totalHint={loaded.totalHint} />
          </>
        ) : (
          <p className="rounded-card bg-surface p-6 text-stone-600 shadow-card">{loaded.reason}</p>
        )}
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
    const [updates, positions, positionUpdates, records, settings] = await Promise.all([
      loadBalanceUpdates(),
      loadMapPositions(),
      loadPositionBalances(),
      loadRsuRecords(),
      loadHouseholdSettings(),
    ]);
    const balances = { updates, positions: { positions, updates: positionUpdates } };
    const reading = readPlannedProject({
      project,
      sources: planning.sources,
      plans: planning.plans,
      movements: planning.movements,
      taxRates: planning.taxRates,
      rate: planning.rate,
    });
    const names = {
      account: (accountId: string) => planning.context.accounts.find((account) => account.id === accountId)?.name ?? "—",
      plan: (planId: string) => planning.plans.find((plan) => plan.id === planId)?.name ?? "—",
    };
    const known = records.grants.length === 0 ? null : latestKnownPrice(records);
    const todaysRate = planning.rate === null ? "" : String(planning.rate.rate.rate);

    let total = zero(project.currency);
    const rows: CreateRow[] = reading.sources.map((entry) => {
      const { source } = entry;
      const readiness = readinessOf(source, {
        plans: planning.plans,
        movements: planning.movements,
        accounts: planning.context.accounts,
        balances,
        rsu: planning.rsu,
        today: planning.today,
      });
      const currency = entry.amount.currency === "USD" ? "USD" : "ILS";
      let amount = "";
      let amountNote: string | null = null;
      let price: string | null = null;
      let proposal: string | null = null;
      if (source.kind === "savings_plan") {
        amount = entry.saved === null ? "" : plain(entry.saved);
        amountNote = entry.saved === null ? null : `נחסכו ${whole(entry.saved)}`;
      } else if (source.kind === "rsu_sale") {
        price = known === null ? null : sharePriceToDecimalString(known.price).replace(/\.?0+$/, "");
        if (readiness.ready && known !== null) {
          try {
            const proposed = proposeRsuSale({
              rsu: { records, rates: settings.taxRates, fees: settings.fees },
              line: source.line,
              amount: source.amount,
              price: known.price,
              on: planning.today,
              shares: null,
            });
            proposal = `${proposed.proposedShares} מניות · נטו ${format(proposed.sale.netProceeds, { withMinorUnits: false })}`;
          } catch (error) {
            proposal = error instanceof Error ? error.message : String(error);
          }
        }
      } else {
        amount = plain(source.amount);
      }
      if (readiness.ready && entry.inProject !== null) total = add(total, entry.inProject);
      return {
        sourceId: source.id,
        kind: source.kind,
        title: sourceTitle(source, names),
        kindLabel: FUNDING_SOURCE_LABELS[source.kind],
        ready: readiness.ready,
        why: readiness.ready ? null : `${readiness.why ?? ""}${source.kind === "savings_plan" ? " · נשארת מקושרת לפרויקט" : " · לא ייכלל"}`,
        currency,
        amount,
        amountNote,
        rate: currency === project.currency ? null : todaysRate,
        price,
        proposal,
      };
    });

    return {
      kind: "ok" as const,
      name: project.name,
      currency: project.currency === "USD" ? ("USD" as const) : ("ILS" as const),
      rows,
      today: dateKey(planning.today),
      missing: isZero(reading.missing) ? null : whole(reading.missing),
      totalHint: String(Math.round(total.minorUnits / 100)),
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return { kind: "unavailable" as const, reason: "משתנה הסביבה DATABASE_URL אינו מוגדר." };
    return { kind: "unavailable" as const, reason: error instanceof Error ? error.message : String(error) };
  }
}
