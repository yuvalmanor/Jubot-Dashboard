import { describe, expect, it } from "vitest";

import { type Money, add, convert, convertBack, exchangeRate, money, negate, subtract, zero } from "@/domain/money/money";
import {
  type Sale,
  buildGrant,
  buildSale,
  buildVest,
  sharePriceFromMajorUnits,
  statedGrantPrice,
} from "@/domain/rsu/rsu-position";
import { NO_FEES, type TaxRates } from "@/domain/rsu/rsu-tax";
import type { BalanceState } from "@/domain/savings/deposit";
import { earmarkedFunds } from "@/domain/savings/earmarks";
import { type SavingsMovement, type SavingsPlan, buildSavingsPlan, savedSoFar } from "@/domain/savings/savings-plan";
import { WithdrawalRefusedError, withdraw } from "@/domain/savings/withdrawal";
import { snapshotTotal } from "@/domain/snapshot/snapshot";
import { type CalendarDate, calendarDate } from "@/domain/time/calendar-date";
import { calendarMonth } from "@/domain/time/calendar-month";
import { buildMapAccount } from "@/domain/where-is-the-money/account";
import type { BalanceUpdate } from "@/domain/where-is-the-money/balance-history";
import { restateOn, restatedAccounts } from "@/domain/where-is-the-money/restatement";

import {
  type CreateProjectInput,
  type CreatedProject,
  CreateProjectRefusedError,
  type RsuContext,
  type SourceConfirmation,
  createProject,
  proposeRsuSale,
  readinessOf,
} from "./create-project";
import { type FundingSource, buildPlannedProject, projectEarmarksOf } from "./planned-project";
import { type FundingLeg, type Project, buildProjectValuation, legInPotCurrency, legSinceValuation } from "./projects";

const ILS = (shekels: number) => money(Math.round(shekels * 100), "ILS");
const USD = (dollars: number) => money(Math.round(dollars * 100), "USD");
const day = (month: number, date: number): CalendarDate => calendarDate(2026, month, date);
const TODAY = day(12, 13);
const OPENED = calendarDate(2025, 1, 1);

/** שער יציג today: 3.50. The household converted at 3.40 a few days earlier. */
const TODAYS_RATE = exchangeRate("USD", "ILS", 3.5);
const CONVERTED_AT = exchangeRate("USD", "ILS", 3.4);
const RATES: TaxRates = { ordinaryBasisPoints: 6_217, capitalGainsBasisPoints: 2_500 };

const fund = (id: string, name: string) =>
  buildMapAccount(id, { name, currency: "ILS", bucket: "liquid", assetClass: "cash", openedOn: OPENED });
const checking = fund("checking", 'עו"ש');
const ayalon = fund("ayalon", "איילון");
const mor = fund("mor", "מור");
const ACCOUNTS = [checking, ayalon, mor];

const cgm3 = buildPlannedProject("cgm3", { name: "CGM 3", required: USD(150_000) });

/** Ready: 10,000 × 5 into מור, all of it paid. */
const saved = buildSavingsPlan("saved", {
  name: "CGM 3",
  monthly: ILS(10_000),
  target: ILS(50_000),
  months: 5,
  startMonth: calendarMonth(2026, 7),
  accountId: "mor",
  plannedProjectId: "cgm3",
});
/** Not ready: 10,000 × 6 into מור from November, 20,000 in. */
const running = buildSavingsPlan("running", {
  name: "CGM 3 שיפוץ",
  monthly: ILS(10_000),
  target: ILS(60_000),
  months: 6,
  startMonth: calendarMonth(2026, 11),
  accountId: "mor",
  plannedProjectId: "cgm3",
});
const emergency = buildSavingsPlan("emergency", { name: "קרן חירום", startMonth: calendarMonth(2026, 1), accountId: "ayalon" });
const PLANS: readonly SavingsPlan[] = [saved, running, emergency];

const move = (id: string, planId: string, accountId: string, shekels: number, on: CalendarDate, kind: SavingsMovement["kind"] = "deposit"): SavingsMovement => ({
  id,
  planId,
  kind,
  accountId,
  on,
  amount: ILS(shekels),
});
const MOVEMENTS: readonly SavingsMovement[] = [
  move("e0", "emergency", "ayalon", 120_000, day(1, 1), "opening"),
  ...[7, 8, 9, 10, 11].map((month) => move(`s${month}`, "saved", "mor", 10_000, day(month, 10))),
  move("r11", "running", "mor", 10_000, day(11, 10)),
  move("r12", "running", "mor", 10_000, day(12, 10)),
];

const SOURCES: readonly FundingSource[] = [
  { id: "s-fund", plannedProjectId: "cgm3", kind: "fund_withdrawal", accountId: "ayalon", amount: ILS(140_000) },
  { id: "s-saved", plannedProjectId: "cgm3", kind: "savings_plan", planId: "saved" },
  { id: "s-running", plannedProjectId: "cgm3", kind: "savings_plan", planId: "running" },
  { id: "s-rsu", plannedProjectId: "cgm3", kind: "rsu_sale", line: "qualified", amount: USD(20_000) },
  { id: "s-loan", plannedProjectId: "cgm3", kind: "loan", lender: "בנק", amount: USD(30_000) },
  { id: "s-other", plannedProjectId: "cgm3", kind: "other", note: "מתנה", amount: USD(5_000) },
];

const row = (accountId: string, on: CalendarDate, amount: Money): BalanceUpdate => ({ accountId, on, amount, contribution: null });
const BALANCES: BalanceState = {
  updates: [row("checking", day(12, 1), ILS(20_000)), row("ayalon", day(12, 1), ILS(300_000)), row("mor", day(12, 1), ILS(70_000))],
  positions: { positions: [], updates: [] },
};

// Two qualified lots at a stated GP of $100, one unqualified lot, all last priced at $200.
const price = (dollars: string) => sharePriceFromMajorUnits(dollars, "USD");
const g1 = buildGrant("g1", {
  personId: "eden",
  reference: "RSU-2023",
  grantedOn: calendarDate(2023, 1, 15),
  totalShares: 200,
  grantPrice: statedGrantPrice(price("100")),
});
const g2 = buildGrant("g2", { personId: "eden", reference: "RSU-2025", grantedOn: calendarDate(2025, 6, 1), totalShares: 100 });
const v1 = buildVest("v1", { grantId: "g1", vestedOn: calendarDate(2023, 7, 15), shares: 100, priceAtVest: price("150") }, g1);
const v2 = buildVest("v2", { grantId: "g1", vestedOn: calendarDate(2024, 1, 15), shares: 100, priceAtVest: price("180") }, g1);
const v3 = buildVest("v3", { grantId: "g2", vestedOn: calendarDate(2025, 12, 1), shares: 100, priceAtVest: price("200") }, g2);
const RSU: RsuContext = { records: { grants: [g1, g2], vests: [v1, v2, v3], sales: [] }, rates: RATES, fees: NO_FEES };

function input(confirmations: readonly SourceConfirmation[], overrides: Partial<CreateProjectInput> = {}): CreateProjectInput {
  let next = 0;
  return {
    planned: cgm3,
    projectId: "p-cgm3",
    projectNames: ["CGM 1", "CGM 2"],
    sources: SOURCES,
    confirmations,
    plans: PLANS,
    movements: MOVEMENTS,
    accounts: ACCOUNTS,
    balances: BALANCES,
    projectEarmarks: projectEarmarksOf(SOURCES),
    rsu: RSU,
    on: TODAY,
    today: TODAY,
    totalCost: null,
    newId: () => `id-${(next += 1)}`,
    ...overrides,
  };
}

const confirm = (sourceId: string, fields: Partial<SourceConfirmation> = {}): SourceConfirmation => ({
  sourceId,
  amount: null,
  rate: null,
  price: null,
  shares: null,
  ...fields,
});
const FUND = confirm("s-fund", { amount: ILS(140_000), rate: CONVERTED_AT });
const SAVED = confirm("s-saved", { amount: ILS(50_000), rate: CONVERTED_AT });
const SHARES = confirm("s-rsu", { price: price("200") });
const LOAN = confirm("s-loan", { amount: USD(30_000) });
const OTHER = confirm("s-other", { amount: USD(5_000) });

// --- the household total on מיפוי, before and after ------------------------------

interface World {
  readonly balances: BalanceState;
  readonly sales: readonly Sale[];
  readonly projects: readonly Project[];
  readonly totalCosts: ReadonlyMap<string, Money>;
}

function householdTotal(world: World): Money {
  const from = {
    accounts: ACCOUNTS,
    updates: world.balances.updates,
    positions: world.balances.positions,
    projects: world.projects,
    totalCosts: world.totalCosts,
    valuations: [],
    rsu: { grants: [g1, g2], vests: [v1, v2, v3], sales: world.sales },
    rsuAccountId: null,
    rates: [{ on: day(12, 1), rate: TODAYS_RATE, official: true }],
  };
  return snapshotTotal(restateOn(from, TODAY), restatedAccounts(from, TODAY), "ILS");
}

const BEFORE: World = { balances: BALANCES, sales: [], projects: [], totalCosts: new Map() };

function after(created: CreatedProject): World {
  const replaced = (update: BalanceUpdate) =>
    created.balances.some((written) => written.accountId === update.accountId && written.on.day === update.on.day && written.on.month === update.on.month);
  return {
    balances: { ...BALANCES, updates: [...BALANCES.updates.filter((update) => !replaced(update)), ...created.balances] },
    sales: created.sales,
    projects: [created.project],
    totalCosts: new Map([[created.project.id, created.totalCost]]),
  };
}

const balanceOf = (world: World, accountId: string): Money =>
  world.balances.updates.filter((update) => update.accountId === accountId).sort((a, b) => b.on.day - a.on.day)[0]!.amount;

const legNamed = (legs: readonly FundingLeg[], source: string) => legs.find((leg) => leg.source === source);

/** Within an agora: each line is converted on its own, and so rounds on its own. */
function expectAbout(actual: Money, expected: Money) {
  expect(actual.currency).toBe(expected.currency);
  expect(Math.abs(actual.minorUnits - expected.minorUnits)).toBeLessThanOrEqual(2);
}

describe("which sources are ready", () => {
  const context = { plans: PLANS, movements: MOVEMENTS, accounts: ACCOUNTS, balances: BALANCES, rsu: { qualified: USD(40_000), unqualified: USD(20_000) }, today: TODAY };

  it("a plan that finished saving is ready; one still saving is not, and says what it holds", () => {
    expect(readinessOf(SOURCES[1]!, context)).toEqual({ ready: true, why: null });
    const still = readinessOf(SOURCES[2]!, context);
    expect(still.ready).toBe(false);
    expect(still.why).toMatch(/^ממשיכה לחסוך · נחסכו .*20,000/);
  });

  it("a fund withdrawal is ready while the fund holds its amount", () => {
    expect(readinessOf(SOURCES[0]!, context).ready).toBe(true);
    const poor: BalanceState = { ...BALANCES, updates: [row("ayalon", day(12, 1), ILS(100_000))] };
    expect(readinessOf(SOURCES[0]!, { ...context, balances: poor }).ready).toBe(false);
  });

  it("an RSU sale needs a price; a loan and another source are always ready", () => {
    expect(readinessOf(SOURCES[3]!, context).ready).toBe(true);
    expect(readinessOf(SOURCES[3]!, { ...context, rsu: null })).toEqual({ ready: false, why: "אין מחיר מניה" });
    expect(readinessOf(SOURCES[4]!, context).ready).toBe(true);
    expect(readinessOf(SOURCES[5]!, context).ready).toBe(true);
  });
});

describe("a partial create", () => {
  const created = createProject(input([FUND, SAVED, LOAN]));

  it("produces exactly the confirmed legs, in the currency each began in", () => {
    expect(created.legs.map((leg) => leg.source)).toEqual(["איילון", "חיסכון · CGM 3", "הלוואה · בנק"]);
    expect(legNamed(created.legs, "איילון")?.amount).toEqual(ILS(140_000));
    expect(legNamed(created.legs, "איילון")?.rate).toEqual(CONVERTED_AT);
    expect(legNamed(created.legs, "חיסכון · CGM 3")?.amount).toEqual(ILS(50_000));
    expect(legNamed(created.legs, "הלוואה · בנק")?.rate).toBeNull();
    expect(created.project).toMatchObject({ id: "p-cgm3", name: "CGM 3", currency: "USD", accountId: null, startedOn: TODAY });
  });

  it("starts the Total Cost as the sum of the legs in the Project's currency", () => {
    const sum = created.legs.reduce((total, leg) => add(total, legInPotCurrency(leg, created.project)), zero("USD"));
    expect(created.totalCost).toEqual(sum);
    expect(created.totalCost).toEqual(add(add(convertBack(ILS(140_000), CONVERTED_AT), convertBack(ILS(50_000), CONVERTED_AT)), USD(30_000)));
  });

  it("keeps the running plan linked, now to the Project too, and archives the one it spent", () => {
    expect(created.linkedPlanIds).toEqual(expect.arrayContaining(["saved", "running"]));
    expect(created.archived).toEqual([{ planId: "saved", on: TODAY }]);
    expect(created.movements.every((movement) => movement.planId === "saved")).toBe(true);
  });

  it("returns the unconfirmed fund Earmark to פנוי and keeps the rest only as the record", () => {
    const partial = createProject(input([SAVED, LOAN]));
    expect(partial.releasedEarmarks).toEqual([{ plannedProjectId: "cgm3", accountId: "ayalon", amount: ILS(140_000) }]);
    expect(partial.leftOnRecord).toEqual(["s-rsu", "s-other"]);
    // With the Planned Project made, nothing it claimed is on איילון's bar.
    const bar = earmarkedFunds({ accounts: ACCOUNTS, updates: BALANCES.updates, positions: BALANCES.positions, plans: PLANS, movements: MOVEMENTS, projectEarmarks: [], today: TODAY });
    expect(bar.find((entry) => entry.account.id === "ayalon")?.breakdown.free).toEqual(ILS(180_000));
  });

  it("refuses a running plan, an unknown source and nothing confirmed at all", () => {
    expect(() => createProject(input([confirm("s-running", { amount: ILS(20_000), rate: CONVERTED_AT })]))).toThrow(/ממשיכה לחסוך/);
    expect(() => createProject(input([confirm("elsewhere", { amount: ILS(1) })]))).toThrow(CreateProjectRefusedError);
    expect(() => createProject(input([]))).toThrow("יש לאשר לפחות מקור אחד");
  });
});

describe("what צור פרויקט moves on מיפוי", () => {
  const created = createProject(input([FUND, SAVED, SHARES, LOAN, OTHER]));
  const world = after(created);

  it("lowers each fund by what was confirmed, with a negative Contribution", () => {
    expect(balanceOf(world, "ayalon")).toEqual(ILS(160_000));
    expect(balanceOf(world, "mor")).toEqual(ILS(20_000));
    expect(created.balances.find((update) => update.accountId === "ayalon")?.contribution).toEqual(ILS(-140_000));
    expect(created.balances.find((update) => update.accountId === "mor")?.contribution).toEqual(ILS(-50_000));
    expect(balanceOf(world, "checking")).toEqual(ILS(20_000));
  });

  it("arrives on the Project's line at its Total Cost", () => {
    const sum = created.legs.reduce((total, leg) => add(total, legInPotCurrency(leg, created.project)), zero("USD"));
    expect(created.totalCost).toEqual(sum);
  });

  it("moves the household total only by the rate, the RSU tax, and up by the loan and the other source", () => {
    const shekelLegs = created.legs.filter((leg) => leg.amount.currency === "ILS");
    const shekelsOut = shekelLegs.reduce((total, leg) => add(total, leg.amount), zero("ILS"));
    const shekelsArrived = convert(
      shekelLegs.reduce((total, leg) => add(total, legInPotCurrency(leg, created.project)), zero("USD")),
      TODAYS_RATE,
    );
    const rsu = legNamed(created.legs, "RSU · עברו שנתיים")!;
    const sold = created.sales.reduce((total, sale) => total + sale.shares, 0);
    const rsuTax = subtract(USD(200 * sold), rsu.amount);

    const expected = add(
      add(subtract(shekelsArrived, shekelsOut), negate(convert(rsuTax, TODAYS_RATE))),
      convert(USD(35_000), TODAYS_RATE),
    );
    expectAbout(subtract(householdTotal(world), householdTotal(BEFORE)), expected);
  });

  it("at today's rate, with no RSU and no loan, leaves the total where it was", () => {
    const flat = createProject(input([{ ...FUND, rate: TODAYS_RATE }, { ...SAVED, rate: TODAYS_RATE }]));
    expectAbout(householdTotal(after(flat)), householdTotal(BEFORE));
  });

  it("can start from a typed Total Cost instead", () => {
    const typed = createProject(input([LOAN], { totalCost: USD(40_000) }));
    expect(typed.totalCost).toEqual(USD(40_000));
  });

  it("refuses a dollar leg into a dollar Project without a rate only where one is needed", () => {
    expect(() => createProject(input([{ ...FUND, rate: null }]))).toThrow("לאיילון חסר שער המרה");
    expect(createProject(input([{ ...LOAN, rate: CONVERTED_AT }])).legs[0]?.rate).toBeNull();
  });

  it("refuses more than the fund's Earmark and פנוי, and a name another Project has", () => {
    expect(() => createProject(input([{ ...FUND, amount: ILS(180_001) }]))).toThrow(/עד .*180,000/);
    expect(() => createProject(input([LOAN], { projectNames: ["CGM 3"] }))).toThrow("כבר יש פרויקט בשם CGM 3");
  });

  it("refuses a day before a later balance of a fund it lowers", () => {
    const later: BalanceState = { ...BALANCES, updates: [...BALANCES.updates, row("ayalon", day(12, 10), ILS(301_000))] };
    expect(() => createProject(input([FUND], { balances: later, on: day(12, 5) }))).toThrow(CreateProjectRefusedError);
  });
});

describe("the RSU sale", () => {
  it("proposes shares only from the chosen line's lots, aiming at the planned net", () => {
    const proposal = proposeRsuSale({ rsu: RSU, line: "qualified", amount: USD(20_000), price: price("200"), on: TODAY, shares: null });
    expect(proposal.target).toEqual(USD(15_000));
    expect(proposal.availableShares).toBe(200);
    expect(proposal.allocations.map((allocation) => allocation.lot.vest.id)).toEqual(["v1", "v2"]);
    expect(proposal.sale.netProceeds.minorUnits).toBeGreaterThanOrEqual(USD(15_000).minorUnits);
    expect(proposal.sale.unqualifiedShares).toBe(0);

    const early = proposeRsuSale({ rsu: RSU, line: "unqualified", amount: USD(10_000), price: price("200"), on: TODAY, shares: null });
    expect(early.allocations.map((allocation) => allocation.lot.vest.id)).toEqual(["v3"]);
  });

  it("records each lot's part as its own sale, and the leg is what the sale netted", () => {
    const created = createProject(input([confirm("s-rsu", { price: price("200"), shares: 150 })]));
    // The proposal's own shares first, then the rest of the line, oldest first: never v3.
    expect(created.sales.map((sale) => [sale.vestId, sale.shares])).toEqual([
      ["v1", 50],
      ["v2", 100],
    ]);
    expect(created.sales.every((sale) => sale.price.tenThousandths === price("200").tenThousandths)).toBe(true);
    const proposal = proposeRsuSale({ rsu: RSU, line: "qualified", amount: USD(20_000), price: price("200"), on: TODAY, shares: 150 });
    expect(created.legs[0]?.amount).toEqual(proposal.sale.netProceeds);
    expect(created.legs[0]?.rate).toBeNull();
  });

  it("refuses more shares than the line holds, and a lot the RSU page already sold down", () => {
    expect(() => createProject(input([confirm("s-rsu", { price: price("200"), shares: 201 })]))).toThrow('בשורה "עברו שנתיים" יש 200 מניות');
    const sold = buildSale("x1", { vestId: "v1", soldOn: day(12, 1), shares: 100, price: price("200") }, v1);
    const rsu: RsuContext = { ...RSU, records: { ...RSU.records, sales: [sold] } };
    const created = createProject(input([confirm("s-rsu", { price: price("200"), shares: 100 })], { rsu }));
    expect(created.sales.map((sale) => [sale.vestId, sale.shares])).toEqual([["v2", 100]]);
    expect(() => createProject(input([confirm("s-rsu", { price: price("200"), shares: 101 })], { rsu }))).toThrow(/יש 100 מניות/);
  });
});

describe("a later Withdrawal of a linked plan", () => {
  const created = createProject(input([FUND, LOAN]));
  const linked: SavingsPlan = { ...running, projectId: created.project.id };
  const full = [...MOVEMENTS, ...[1, 2, 3, 4].map((month) => move(`r+${month}`, "running", "mor", 10_000, day(12, 11)))];
  const world = after(created);

  it("is refused without the Project, and allowed into it", () => {
    expect(() => withdraw({ plan: linked, accounts: ACCOUNTS, on: TODAY, amounts: [{ accountId: "mor", amount: ILS(60_000) }], newId: () => "w" }, full, world.balances)).toThrow(
      WithdrawalRefusedError,
    );
  });

  it("adds a Funding Leg and raises the Total Cost by the same amount, leaving the total unchanged but for the rate", () => {
    expect(savedSoFar(linked, full)).toEqual(ILS(60_000));
    let next = 0;
    const outcome = withdraw(
      {
        plan: linked,
        accounts: ACCOUNTS,
        on: TODAY,
        amounts: [{ accountId: "mor", amount: ILS(60_000) }],
        newId: () => `w-${(next += 1)}`,
        into: { project: created.project, totalCost: created.totalCost, rate: CONVERTED_AT, legId: "leg-2" },
      },
      full,
      world.balances,
    );
    expect(outcome.leg).toMatchObject({ id: "leg-2", projectId: "p-cgm3", source: "חיסכון · CGM 3 שיפוץ", amount: ILS(60_000), rate: CONVERTED_AT });
    const leg = outcome.leg!;
    expect(outcome.totalCost).toEqual(add(created.totalCost, legInPotCurrency(leg, created.project)));

    const later: World = {
      ...world,
      balances: { ...world.balances, updates: [...world.balances.updates.filter((update) => update.accountId !== "mor"), ...outcome.balances] },
      totalCosts: new Map([[created.project.id, outcome.totalCost!]]),
    };
    expect(balanceOf(later, "mor")).toEqual(ILS(10_000));
    const rateOnly = subtract(convert(legInPotCurrency(leg, created.project), TODAYS_RATE), ILS(60_000));
    expectAbout(subtract(householdTotal(later), householdTotal(world)), rateOnly);
  });
});

describe("a Project whose Valuation came before a leg", () => {
  const created = createProject(input([LOAN], { on: day(12, 1) }));
  const valuation = buildProjectValuation(
    "val-1",
    { projectId: created.project.id, amount: USD(40_000), basis: "estimate", source: "דוח הספונסר", statedOn: day(12, 5) },
    created.project,
  );

  it("asks for a new Valuation once a later leg arrives, and not before", () => {
    expect(legSinceValuation(created.legs, [], created.project.id)).toBe(false);
    expect(legSinceValuation(created.legs, [valuation], created.project.id)).toBe(false);
    const later = { ...created.legs[0]!, id: "leg-later", paidOn: TODAY };
    expect(legSinceValuation([...created.legs, later], [valuation], created.project.id)).toBe(true);
  });
});
