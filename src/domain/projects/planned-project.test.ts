import { describe, expect, it } from "vitest";

import { exchangeRate, money } from "@/domain/money/money";
import type { TaxRates } from "@/domain/rsu/rsu-tax";
import { earmarkedFunds, earmarksIn, fundBreakdown } from "@/domain/savings/earmarks";
import { type SavingsMovement, buildSavingsPlan, savedSoFar } from "@/domain/savings/savings-plan";
import { readTheMonth } from "@/domain/savings/the-month";
import { WithdrawalRefusedError, withdraw } from "@/domain/savings/withdrawal";
import { calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";
import { buildMapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";

import {
  type FundChoice,
  type FundingSource,
  InvalidPlannedProjectError,
  type PlanningRate,
  type SourceContext,
  buildFundingSource,
  buildPlannedProject,
  deletePlannedProject,
  editPlanSource,
  figuresIn,
  projectEarmarksOf,
  readPlannedProject,
  removeFundingSource,
  savingsPlanSource,
} from "./planned-project";

const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");
const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");
const TODAY = calendarDate(2026, 12, 13);
const OPENED = calendarDate(2025, 1, 1);

/** The household's own rates, not the defaults: a source must read the settings it is given. */
const RATES: TaxRates = { ordinaryBasisPoints: 6_217, capitalGainsBasisPoints: 2_500 };

/** שער יציג of the day: 3.70 shekels to the dollar. */
const RATE: PlanningRate = { rate: exchangeRate("USD", "ILS", 3.7), name: "שער יציג", on: TODAY };

const cgm3 = buildPlannedProject("cgm3", { name: "CGM 3", required: USD(150_000) });

const fund = (id: string, name: string) =>
  buildMapAccount(id, { name, currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED });
const checking = fund("checking", 'עו"ש');
const ayalon = fund("ayalon", "איילון");
const mor = fund("mor", "מור");

const emergency = buildSavingsPlan("emergency", {
  name: "קרן חירום",
  startMonth: calendarMonth(2026, 9),
  accountId: "ayalon",
});
const EMERGENCY_OPENING: SavingsMovement = {
  id: "open-1",
  planId: "emergency",
  kind: "opening",
  accountId: "ayalon",
  on: calendarDate(2026, 9, 1),
  amount: ILS(120_000),
};

/** איילון holds 400,000: the emergency fund's 120,000 and 280,000 פנוי. */
const AYALON_BALANCE = ILS(400_000);
const ayalonChoice = (sources: readonly FundingSource[] = []): FundChoice => ({
  accountId: "ayalon",
  name: "איילון",
  breakdown: fundBreakdown(AYALON_BALANCE, earmarksIn("ayalon", [EMERGENCY_OPENING], projectEarmarksOf(sources))),
});

const context = (sources: readonly FundingSource[] = []): SourceContext => ({
  funds: [ayalonChoice(sources)],
  rsu: { qualified: USD(80_000), unqualified: USD(30_000) },
});

/** CGM 3 with one source of each kind. */
function cgm3Sources() {
  const fromAyalon = buildFundingSource("s-fund", "cgm3", { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(185_000) }, context());
  const rsu = buildFundingSource("s-rsu", "cgm3", { kind: "rsu_sale", line: "qualified", amount: USD(40_000) }, context());
  const loan = buildFundingSource("s-loan", "cgm3", { kind: "loan", lender: "בנק הפועלים", amount: ILS(74_000) }, context());
  const other = buildFundingSource("s-other", "cgm3", { kind: "other", note: "מתנה", amount: USD(5_000) }, context());
  const { plan, source } = savingsPlanSource({
    sourceId: "s-plan",
    planId: "cgm3-plan",
    project: cgm3,
    terms: { monthly: ILS(10_000), months: 5, accountId: "mor" },
    today: TODAY,
  });
  return { sources: [plan, fromAyalon, rsu, loan, other] as const, plan, planSource: source, all: [source, fromAyalon, rsu, loan, other] };
}

describe("a Planned Project", () => {
  it("has a name and a required amount, whose currency is the Project's", () => {
    expect(cgm3).toEqual({ id: "cgm3", name: "CGM 3", currency: "USD", required: USD(150_000) });
    expect(() => buildPlannedProject("x", { name: " ", required: USD(1) })).toThrow(InvalidPlannedProjectError);
    expect(() => buildPlannedProject("x", { name: "CGM 4", required: USD(0) })).toThrow(InvalidPlannedProjectError);
  });
});

describe("covered and missing", () => {
  it("read every source in the Project's currency at the rate handed in, and name it", () => {
    const { plan, all } = cgm3Sources();
    const deposit: SavingsMovement = {
      id: "d1",
      planId: plan.id,
      kind: "deposit",
      accountId: "mor",
      on: TODAY,
      amount: ILS(10_000),
    };
    const reading = readPlannedProject({ project: cgm3, sources: all, plans: [plan], movements: [deposit], taxRates: RATES, rate: RATE });

    const by = (id: string) => reading.sources.find((source) => source.source.id === id)!;
    // 10,000 × 5 = 50,000₪ at 3.70: $13,513.51, of which 10,000₪ saved so far.
    expect(by("s-plan")).toMatchObject({ amount: ILS(50_000), net: ILS(50_000), inProject: USD(13_513.51), converted: true, saved: ILS(10_000) });
    // 185,000₪ at 3.70 is $50,000.
    expect(by("s-fund")).toMatchObject({ amount: ILS(185_000), inProject: USD(50_000), converted: true });
    // $40,000 of Qualified Shares less 25%, once: $30,000. Already dollars, so not converted.
    expect(by("s-rsu")).toMatchObject({ amount: USD(40_000), tax: USD(10_000), net: USD(30_000), inProject: USD(30_000), converted: false });
    expect(by("s-loan")).toMatchObject({ inProject: USD(20_000), converted: true });
    expect(by("s-other")).toMatchObject({ inProject: USD(5_000), converted: false });

    expect(reading.needed).toEqual(USD(150_000));
    expect(reading.covered).toEqual(USD(118_513.51));
    expect(reading.missing).toEqual(USD(31_486.49));
    expect(reading.beyond).toEqual(USD(0));
    expect(reading.rate).toEqual(RATE);
    expect(reading.unconverted).toEqual([]);
  });

  it("convert the other way for a shekel Project, at the same named rate", () => {
    const flat = buildPlannedProject("flat", { name: "דירה", required: ILS(500_000) });
    const loan = buildFundingSource("l", "flat", { kind: "loan", lender: "אבא", amount: USD(100_000) }, context());
    const own = buildFundingSource("o", "flat", { kind: "other", note: null, amount: ILS(200_000) }, context());
    const reading = readPlannedProject({ project: flat, sources: [loan, own], plans: [], movements: [], taxRates: RATES, rate: RATE });

    expect(reading.sources.map((source) => source.inProject)).toEqual([ILS(370_000), ILS(200_000)]);
    expect(reading.covered).toEqual(ILS(570_000));
    expect(reading.missing).toEqual(ILS(0));
    expect(reading.beyond).toEqual(ILS(70_000));
  });

  it("never convert at a rate nobody named: without one, a foreign source is counted nowhere", () => {
    const { plan, all } = cgm3Sources();
    const reading = readPlannedProject({ project: cgm3, sources: all, plans: [plan], movements: [], taxRates: RATES, rate: null });

    expect(reading.unconverted).toEqual(["s-plan", "s-fund", "s-loan"]);
    expect(reading.covered).toEqual(USD(35_000));
    expect(reading.missing).toEqual(USD(115_000));
    expect(reading.rate).toBeNull();
  });

  it("name no rate when every source is already in the Project's currency", () => {
    const loan = buildFundingSource("l", "cgm3", { kind: "loan", lender: "Mercury", amount: USD(150_000) }, context());
    const reading = readPlannedProject({ project: cgm3, sources: [loan], plans: [], movements: [], taxRates: RATES, rate: RATE });
    expect(reading.rate).toBeNull();
    expect(reading.missing).toEqual(USD(0));
  });

  it("read a dollar Project's figures in shekels too, still adding up", () => {
    const { plan, all } = cgm3Sources();
    const reading = readPlannedProject({ project: cgm3, sources: all, plans: [plan], movements: [], taxRates: RATES, rate: RATE });
    // $150,000 at 3.70 is 555,000₪; $118,513.51 is 438,499.99₪; missing is the difference.
    expect(figuresIn(reading, "ILS", RATE)).toEqual({
      needed: ILS(555_000),
      covered: ILS(438_499.99),
      missing: ILS(116_500.01),
      beyond: ILS(0),
    });
  });

  it("read the shekels of a dollar Project whose sources are all dollars, at the rate handed in", () => {
    const loan = buildFundingSource("l", "cgm3", { kind: "loan", lender: "Mercury", amount: USD(160_000) }, context());
    const reading = readPlannedProject({ project: cgm3, sources: [loan], plans: [], movements: [], taxRates: RATES, rate: RATE });
    expect(figuresIn(reading, "ILS", RATE)).toEqual({
      needed: ILS(555_000),
      covered: ILS(592_000),
      missing: ILS(0),
      beyond: ILS(37_000),
    });
  });

  it("give no second reading for a shekel Project, or without a rate", () => {
    const flat = buildPlannedProject("flat", { name: "דירה", required: ILS(500_000) });
    const shekels = readPlannedProject({ project: flat, sources: [], plans: [], movements: [], taxRates: RATES, rate: RATE });
    expect(figuresIn(shekels, "ILS", RATE)).toBeNull();
    const dollars = readPlannedProject({ project: cgm3, sources: [], plans: [], movements: [], taxRates: RATES, rate: null });
    expect(figuresIn(dollars, "ILS", null)).toBeNull();
  });
});

describe("an RSU source", () => {
  it("brings its gross amount less its line's tax rate, applied once — Qualified Shares", () => {
    const source = buildFundingSource("q", "cgm3", { kind: "rsu_sale", line: "qualified", amount: USD(10_000) }, context());
    const [reading] = readPlannedProject({ project: cgm3, sources: [source], plans: [], movements: [], taxRates: RATES, rate: RATE }).sources;
    expect(reading).toMatchObject({ taxBasisPoints: 2_500, tax: USD(2_500), net: USD(7_500), inProject: USD(7_500) });
  });

  it("brings its gross amount less its line's tax rate, applied once — Unqualified Shares", () => {
    const source = buildFundingSource("u", "cgm3", { kind: "rsu_sale", line: "unqualified", amount: USD(10_000) }, context());
    const [reading] = readPlannedProject({ project: cgm3, sources: [source], plans: [], movements: [], taxRates: RATES, rate: RATE }).sources;
    expect(reading).toMatchObject({ taxBasisPoints: 6_217, tax: USD(6_217), net: USD(3_783), inProject: USD(3_783) });
  });

  it("reads the household's own rates, not the defaults", () => {
    const source = buildFundingSource("q", "cgm3", { kind: "rsu_sale", line: "qualified", amount: USD(10_000) }, context());
    const rates: TaxRates = { ordinaryBasisPoints: 5_000, capitalGainsBasisPoints: 3_000 };
    const [reading] = readPlannedProject({ project: cgm3, sources: [source], plans: [], movements: [], taxRates: rates, rate: RATE }).sources;
    expect(reading?.net).toEqual(USD(7_000));
  });

  it("is no more than its line is worth, and needs a share price", () => {
    expect(() =>
      buildFundingSource("u", "cgm3", { kind: "rsu_sale", line: "unqualified", amount: USD(30_000.01) }, context()),
    ).toThrow(InvalidPlannedProjectError);
    expect(() =>
      buildFundingSource("q", "cgm3", { kind: "rsu_sale", line: "qualified", amount: USD(1) }, { ...context(), rsu: null }),
    ).toThrow(InvalidPlannedProjectError);
    expect(() =>
      buildFundingSource("q", "cgm3", { kind: "rsu_sale", line: "qualified", amount: ILS(1) }, context()),
    ).toThrow(InvalidPlannedProjectError);
  });
});

describe("a fund-withdrawal source", () => {
  it("is the Project's Earmark on the fund, so the money it will draw is no longer פנוי", () => {
    const source = buildFundingSource("s-fund", "cgm3", { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(185_000) }, context());
    const breakdown = ayalonChoice([source]).breakdown;
    expect(breakdown.earmarks).toEqual([
      { owner: "plan", ownerId: "emergency", amount: ILS(120_000) },
      { owner: "planned_project", ownerId: "cgm3", amount: ILS(185_000) },
    ]);
    expect(breakdown.free).toEqual(ILS(95_000));
  });

  it("claims no more than the fund's פנוי, though an edit may keep its own", () => {
    const source = buildFundingSource("s-fund", "cgm3", { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(185_000) }, context());
    expect(() =>
      buildFundingSource("s-2", "cgm3", { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(95_000.01) }, context([source])),
    ).toThrow(InvalidPlannedProjectError);
    const edited = buildFundingSource(
      "s-fund",
      "cgm3",
      { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(280_000) },
      context([source]),
      source,
    );
    expect(edited).toMatchObject({ amount: ILS(280_000) });
  });

  it("puts a fund that only a Planned Project draws from on the bars of חסכונות and מיפוי", () => {
    const source = buildFundingSource("s-fund", "cgm3", { kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(50_000) }, context());
    const updates: BalanceUpdate[] = [{ accountId: "ayalon", on: TODAY, amount: ILS(80_000), contribution: null }];
    const funds = earmarkedFunds({
      accounts: [ayalon],
      updates,
      positions: { positions: [], updates: [] },
      plans: [],
      movements: [],
      projectEarmarks: projectEarmarksOf([source]),
      today: TODAY,
    });
    expect(funds).toHaveLength(1);
    expect(funds[0]?.breakdown).toMatchObject({ earmarked: ILS(50_000), free: ILS(30_000) });
  });
});

describe("a Savings Plan source", () => {
  it("creates a real plan linked to the Project, which appears in החודש", () => {
    const { plan, planSource } = cgm3Sources();
    expect(plan).toMatchObject({
      name: "CGM 3",
      monthly: ILS(10_000),
      target: ILS(50_000),
      months: 5,
      startMonth: calendarMonth(2026, 12),
      accountIds: ["mor"],
      plannedProjectId: "cgm3",
    });
    expect(planSource).toEqual({ id: "s-plan", plannedProjectId: "cgm3", kind: "savings_plan", planId: "cgm3-plan" });

    const month = readTheMonth({
      today: TODAY,
      plans: [plan],
      deposits: [],
      movements: [],
      accounts: [checking, mor],
      sourceAccountId: "checking",
      updates: [],
      positions: { positions: [], updates: [] },
      ledger: { saving: ILS(0), completeness: "complete" },
    });
    expect(month.rows.map((row) => [row.plan.id, row.defaultAmount])).toEqual([["cgm3-plan", ILS(10_000)]]);
  });

  it("cannot be withdrawn on its own", () => {
    const { plan } = cgm3Sources();
    const deposit: SavingsMovement = { id: "d1", planId: plan.id, kind: "deposit", accountId: "mor", on: TODAY, amount: ILS(10_000) };
    expect(() =>
      withdraw(
        { plan, accounts: [mor], on: TODAY, amounts: [{ accountId: "mor", amount: ILS(10_000) }], newId: () => "w" },
        [deposit],
        { updates: [{ accountId: "mor", on: TODAY, amount: ILS(10_000), contribution: ILS(10_000) }], positions: { positions: [], updates: [] } },
      ),
    ).toThrow(WithdrawalRefusedError);
  });

  it("reads the plan's own amount, so an edit to the plan moves the source", () => {
    const { plan, all } = cgm3Sources();
    const edited = editPlanSource(plan, { monthly: ILS(12_000), months: 6 }, []);
    expect(edited).toMatchObject({ target: ILS(72_000), plannedProjectId: "cgm3", accountIds: ["mor"] });
    const reading = readPlannedProject({ project: cgm3, sources: all, plans: [edited], movements: [], taxRates: RATES, rate: RATE });
    expect(reading.sources.find((source) => source.source.id === "s-plan")?.amount).toEqual(ILS(72_000));
  });
});

describe("removing", () => {
  it("deleting a Planned Project releases its Earmarks and unlinks its plans, which keep their money", () => {
    const { plan, all } = cgm3Sources();
    const deposit: SavingsMovement = { id: "d1", planId: plan.id, kind: "deposit", accountId: "mor", on: TODAY, amount: ILS(10_000) };
    const unrelated = buildFundingSource("x", "other", { kind: "loan", lender: "אבא", amount: ILS(1) }, context());

    const release = deletePlannedProject(cgm3, [...all, unrelated], [plan, emergency]);

    expect(release.sourceIds).toEqual(["s-plan", "s-fund", "s-rsu", "s-loan", "s-other"]);
    expect(release.releasedEarmarks).toEqual([{ plannedProjectId: "cgm3", accountId: "ayalon", amount: ILS(185_000) }]);
    expect(release.unlinkedPlans).toEqual([{ ...plan, plannedProjectId: null }]);
    expect(savedSoFar(release.unlinkedPlans[0]!, [deposit])).toEqual(ILS(10_000));

    // What the fund reads once the sources are gone: the Project's Earmark is פנוי again.
    const remaining = all.filter((source) => !release.sourceIds.includes(source.id));
    expect(ayalonChoice(remaining).breakdown.free).toEqual(ILS(280_000));
  });

  it("unlinks a plan linked to the Project even without a source", () => {
    const linked = { ...emergency, plannedProjectId: "cgm3" };
    expect(deletePlannedProject(cgm3, [], [linked]).unlinkedPlans).toEqual([{ ...linked, plannedProjectId: null }]);
  });

  it("removing one source releases what that one held", () => {
    const { plan, planSource, all } = cgm3Sources();
    expect(removeFundingSource(planSource, [plan]).unlinkedPlans).toEqual([{ ...plan, plannedProjectId: null }]);
    const fundSource = all.find((source) => source.kind === "fund_withdrawal")!;
    expect(removeFundingSource(fundSource, [plan])).toEqual({
      sourceIds: ["s-fund"],
      releasedEarmarks: [{ plannedProjectId: "cgm3", accountId: "ayalon", amount: ILS(185_000) }],
      unlinkedPlans: [],
    });
  });
});
