# Plan: Savings and Planned Projects — חסכונות, and the לוח תכנון rebuilt inside פרויקטים

> Source PRD: [docs/prd/savings-and-planned-projects.md](../docs/prd/savings-and-planned-projects.md)
> Continues: [plans/where-is-the-money.md](where-is-the-money.md). Phase numbering continues from its Phase 39.
> Supporting docs: [CONTEXT.md](../CONTEXT.md), ADRs
> [0004](../docs/adr/0004-framework-free-domain-modules-on-a-zero-cost-stack.md),
> [0005](../docs/adr/0005-illiquid-assets-carry-their-latest-stated-valuation.md),
> [0007](../docs/adr/0007-where-is-the-money-keeps-dated-balances-per-account.md)

Four phases, and the first two are useful without the last two. Phase 40 is the monthly
ritual end to end. Phase 41 completes savings: Earmarks, lifecycle and spending. Phase 42
plans a Project, and Phase 43 turns the plan into a real one.

---

## Architectural decisions

These hold across every phase. They were settled in the design session of 2026-12-12 and
are not reopened per phase.

### Language

- **Terms:** Savings Plan (תוכנית חיסכון), Earmark (ייעוד), פנוי / חסר, Deposit (הפקדה),
  Withdrawal (משיכה), Planned Project (פרויקט בתכנון) and Funding Source (מקור מימון).
- **Saving** (חיסכון) keeps its meaning, `הכנסות − הוצאות`, and appears only as "נחסך לפי
  המאזן".
- **CONTEXT.md is updated in the phase that introduces each term.** Scenario, Funding Plan
  and scenario Deal Terms leave it in Phase 40.

### Routes

- `/savings` (חסכונות) takes לוח תכנון's place in the side navigation.
- `/projects` gains the "בתכנון" section. A Planned Project has its own page under
  `/projects/planned/[id]`, and צור פרויקט is a step of that page.
- `/planning` and every sub-route are deleted in Phase 40. They redirect to `/savings`.
- Every write is a server action behind the existing household sign-in.

### Schema

- **`savings_plans`:** name, monthly amount and currency (ILS), optional target, optional
  months, start month, optional link to a Planned Project and to a Project, archived date.
- **`savings_plan_accounts`:** the Accounts a plan deposits into, and the default one.
- **`savings_movements`:** one signed, dated row per Deposit, Withdrawal, assignment of
  פנוי, release, or opening figure per Account, with an optional per-Position breakdown.
  Only Deposits and Withdrawals move balances.
- **`earmarks` (new shape):** an Account plus exactly one owner, a Savings Plan or a Planned
  Project. A plan's Earmark is derived from its movements. A Planned Project's Earmark is its
  fund-withdrawal source's amount.
- **`planned_projects`:** name, currency, required amount, and the Project it became.
  It is a separate table, so no reader of `projects` ever sees a plan.
- **`funding_sources`:** on a Planned Project. Kind (`savings_plan`, `fund_withdrawal`,
  `rsu_sale`, `loan`, `other`), amount, currency, and the reference each kind needs.
- **Balance rows:** Deposits and Withdrawals write the existing `account_balances` /
  `position_balances` with `contribution_minor` set, one row per Account per day. A
  Contribution may be negative.

### Rules every phase keeps

- **Domain modules stay framework-free (ADR 0004).** Each operation returns one value
  holding every change, and the server action writes it in one transaction.
- **Invariants, each covered by tests:**
  - a Deposit and its undo leave the household total on מיפוי unchanged;
  - a Withdrawal lowers it by exactly what left;
  - צור פרויקט moves it only by rate and RSU tax (and up by a loan);
  - a Deposit never writes an Entry.
- **UX:** numbers over sentences, one primary action per screen, no explanatory paragraphs.
  The sketches agreed in the design session are the reference.

---

## Phase 40: חסכונות and the monthly ritual

**User stories**: 1–6, 9, 16, 17, 24–28, 30–39, 67, 68

### What to build

The first usable version of חסכונות: create a plan, then do the month in החודש.

- **The old לוח תכנון goes.**
  - Its pages and the home page's planning panel are removed.
  - Its tables (scenarios, funding plans, executions, patterns, scenario deal terms, the
    old earmarks) are dropped with their data.
  - `/planning` redirects to `/savings`.
- **"קרנות כספיות סה"כ" is split.** It closes on the split date, and one Account opens per
  fund with that day's balance. Its history stays as it is.
- **Savings Plans.** A plan has a name, a monthly amount, an optional target, optional
  months, and one Account. A brokerage Account with Positions counts as one Account. A plan
  starts in the month it is created.
  - A plan with a target reads "X / Y · חודש n מתוך m" with a bar.
  - A plan without one reads "הופקדו X מאז …" with a small cumulative line.
- **החודש:**
  - **Step 1, the עו"ש.** Yuval's balance is updated first. An update made on מיפוי this
    month counts. Until then, deposits are greyed and refused.
  - **Step 2, the deposits.** There is one row per active plan, with its amount prefilled
    and editable. Confirming a row raises the fund and lowers the עו"ש on מיפוי, with
    paired ±Contributions. The row then shows "עו"ש A → B".
  - **Brokerage rows** open into one field per Position, with last month's amount as a
    grey hint, the typed total against the plan's amount, and "add index fund".
  - **The top of the screen** shows נחסך לפי המאזן ("המאזן עוד לא מלא" when incomplete),
    מתוכנן and נשאר בעו"ש.
  - **"Confirm all"** confirms every row except an empty brokerage row.
  - **Undo** works on this month's deposits only. Same-day rows accumulate, and undo
    subtracts. After a later typed balance, undo removes only the Contribution.
- **An ADR amends 0007.** It records that balances moved by marked movements write the same
  dated rows a hand update would. `recordBalance` accepts a negative Contribution.

### Acceptance criteria

- [x] `/planning` and its sub-routes redirect to `/savings`, and the home page has no
      planning panel.
- [x] The scenario tables and the old earmarks table are gone. Nothing in `src` imports the
      old planning code.
- [x] Each money-market fund is its own Account on מיפוי. The total's past balances are
      unchanged, and the household total on the split date is the same before and after.
      _Production, 2026-12-13: the total (490,487 ₪, last read 2026-12-05) closed, and איילון,
      אלטשולר שחם and מור opened at 490,500 ₪ together. The 13 ₪ is eight days of growth
      since the total's last reading, not the split._
- [x] A plan can be created with or without a target and with or without months. Its card
      reads as specified in both forms. Covered by tests.
- [x] Deposits are refused until the עו"ש has a balance dated this month, and an update on
      מיפוי satisfies the check. Covered by tests.
- [x] A Deposit raises the fund (or the Positions typed), lowers the עו"ש by the same
      amount, writes +X and −X Contributions, and writes no Entry. The household total is
      unchanged, and so is the whole's return. Covered by tests.
- [x] Two deposits into one fund on one day leave one row with both amounts and both
      Contributions. Covered by tests.
- [x] Undo restores the fund, the עו"ש and the plan. After a later typed balance it removes
      only the Contribution. A previous month's deposit cannot be undone. Covered by tests.
- [x] The header figures are correct, including the incomplete-מאזן state. Confirm all
      skips an empty brokerage row.
- [x] The ADR is written, and CONTEXT.md has Savings Plan, Deposit and the revised transfer
      rule, without Scenario or Funding Plan.
- [x] Verified in the browser: a full month (update the עו"ש, deposit into a fund and into
      two index funds, undo one, confirm all) moves מיפוי exactly as marked.

---

## Phase 41: Earmarks, plan lifecycle, and spending the money

**User stories**: 7, 8, 10–14, 18–22, 29, 40–43

### What to build

Savings complete: what each fund is made of, and how a plan ends.

- **Plans over several funds.** A deposit picks the fund, defaulting to the last one used.
  The plan's card shows the per-fund split.
- **Earmark bars.** "לפי קרן" on חסכונות, and the same bar when a fund is opened on מיפוי,
  show the Earmarks plus פנוי, or חסר when the balance fell below them. Growth lands in
  פנוי. One tap assigns פנוי to a plan.
- **Opening figure.** A new plan can start from money already deposited before Jubot. A plan
  without a target can also start in a past month.
- **Lifecycle.**
  - A plan shows how far behind its pace it is.
  - It reads "הושלם" at its target or its last month, whichever is first, and leaves
    החודש.
  - It reads "הסתיים · X מתוך Y" when its period ends short, with "extend" and "withdraw".
  - A plan is editable at any time without touching past movements.
  - The plan's page lists its history. (Since moved into the plan's edit dialog on חסכונות.)
- **משיכה.**
  - The funds are prefilled from the plan's Earmarks, and the amounts can be edited.
  - Balances go down on מיפוי with negative Contributions.
  - What is left of an Earmark is released to פנוי.
  - The plan moves to the archive.

### Acceptance criteria

- [x] For a fund, the breakdown shows each Earmark and פנוי, or חסר. Growth appears as
      פנוי. Assigning more than פנוי is refused. Covered by tests.
- [x] A plan's saved amount is the sum of its Earmarks across funds, and moves only with its
      own movements. Covered by tests.
- [x] An opening figure counts toward the plan without moving any balance. Covered by tests.
- [x] Completion by target and by period, ended-short, and the pace shortfall after a
      skipped month are each correct. Edits leave past movements unchanged. Covered by
      tests.
- [x] A Withdrawal lowers the total by exactly what was withdrawn and reads as a negative
      Contribution, not a loss. Its remainder returns to פנוי. Covered by tests.
- [x] The Earmark bar on מיפוי matches the one on חסכונות.
- [x] CONTEXT.md has the new Earmark, פנוי / חסר and Withdrawal.
- [x] Verified in the browser: a car plan over two funds fills, completes and is withdrawn
      for less than its target. The remainder shows as פנוי.
      _Local, 2026-12-13: in one day, since every movement is dated today — an opening figure
      of 40,000 in איילון, a Deposit of 20,000 into מור, and פנוי assigned from both (30,000 and
      10,000) filled 100,000 and read הושלם; a משיכה of 45,000 from each lowered מיפוי's total by
      exactly 90,000 and left 5,000 פנוי in each fund, the same bars on מיפוי and חסכונות._

---

## Phase 42: Planned Projects

**User stories**: 15, 23, 44–56, 65

### What to build

The new לוח תכנון, living in פרויקטים ונכסים.

- **"בתכנון" section.** It sits at the top of `/projects`, above the existing Projects. A
  Planned Project has a name, a currency and a required amount.
- **Funding Sources.** There are five kinds, each in its own currency:
  - **Savings Plan:** creates a real plan linked to the Planned Project, tagged "פרויקט". It
    appears in החודש, and its card has no משיכה.
  - **Fund withdrawal:** places the Project's Earmark on the fund.
  - **RSU:** names a line ("עברו שנתיים" by default) and an amount up to its value. The net
    is after that line's tax.
  - **Loan** and **other.**
- **The page** shows three figures (needed, covered, missing) and one bar by source. Each
  source not in the Project's currency also reads in it at today's שער יציג, marked "לפי
  שער היום". A Savings Plan source shows how much is saved so far.
- **Editing and deleting.** Everything is editable. Deleting a Planned Project releases its
  Earmarks, and its linked plans become ordinary ones.
- **Never shown elsewhere.** A Planned Project appears nowhere on מיפוי, שווי נטו or the
  Annual Review.

### Acceptance criteria

- [x] Covered and missing are computed at a rate that is handed in and named, never an
      implicit one. Mixed currencies are covered by tests.
- [x] An RSU source's net applies its line's tax rate once. Both lines are covered by tests.
- [x] A Savings Plan source creates a linked plan that appears in החודש and cannot be
      withdrawn on its own.
- [x] A fund-withdrawal source shows on the fund's Earmark bar under the Project's name.
      _Read "CGM 3 · בתכנון", so it is never mistaken for the Savings Plan of the same name
      saving for it._
- [x] Deleting a Planned Project releases its Earmarks and unlinks its plans. Covered by
      tests.
- [x] מיפוי, שווי נטו and the Annual Review are identical with and without a Planned
      Project.
      _Local, 2026-12-13: the main text of מיפוי (with and without פנסיוני), שווי נטו, סיכום
      שנתי and 2025 compared before and after deleting CGM 3 — identical but for the fund's
      Earmark bar, the one trace the criterion above asks for._
- [x] CONTEXT.md has Planned Project and Funding Source.
- [x] Verified in the browser: a CGM 3 plan with one source of each kind shows the right
      three figures and bar.
      _Local, 2026-12-13, at a שער יציג of 3.326: $150,000 needed; 10,000 × 5 into איילון
      ($15,033), 185,000 ₪ from איילון ($55,622), $40,000 of עברו שנתיים less 25% ($30,000),
      a 74,000 ₪ loan ($22,249) and $5,000 other — $127,904 covered, $22,096 missing. A
      300,000 ₪ withdrawal from איילון's 294,000 פנוי was refused in the dialog; a 10,000
      Deposit then read as "נחסכו 10,000 מתוך 50,000"._

---

## Phase 43: צור פרויקט

**User stories**: 57–64, 66

### What to build

The plan becomes a Project.

- **The button.** צור פרויקט is always available, with a warning while something is
  missing.
- **The confirmation screen** has one row per source. Rows that are ready can be confirmed,
  each prefilled with its amount, date and rate.
- **What confirming does, per kind:**
  - **Fund and Savings Plan sources** lower the fund on מיפוי with a negative Contribution,
    release the Earmark, and become "converted shekels" Funding Legs at the confirmed rate.
  - **RSU sources** ask for the sale price. Shares are proposed by the existing lot
    selector, run on a position narrowed to the chosen line's lots, and the count is
    editable. A sale is recorded on the RSU page per lot, and the source becomes a "dollars
    from the start" leg.
  - **Loans** become legs.
- **The new Project.** Its Total Cost starts as the sum of the confirmed legs, and is
  editable. It moves to the existing Projects.
- **What stays.** Unconfirmed sources stay on the plan, and a running Savings Plan stays
  linked.
- **A later Withdrawal of a linked plan** adds a Funding Leg and raises Total Cost by the
  same amount. If a Valuation is already stated, the Project shows a short hint to state a
  new one.

### Acceptance criteria

- [x] A partial create (one source not ready) produces exactly the confirmed legs. The
      remaining source stays linked. Covered by tests.
      _`create-project.test.ts`: a running plan is not ready, the create holds only the
      confirmed legs, and the plan comes back in `linkedPlanIds`._
- [x] Funds and RSU lines go down by what was confirmed, and the Project arrives at its
      Total Cost. The total moves only by rate and RSU tax, and up by a loan leg. Covered by
      tests.
      _Tests restate the household total before and after; it moves by the RSU tax and the
      loan and other legs, nothing else. An "other" leg is new money too, like a loan._
- [x] RSU shares come only from the chosen line's lots. Each lot's part becomes its own sale
      and passes the lot's own check. Covered by tests.
      _The selector targets the source's net (amount less the line's tax), since it measures
      net proceeds; the leg is the sale's actual net. An edited count takes the proposal's
      lots first, then the line's other lots oldest first._
- [x] A later linked Withdrawal adds a leg and raises Total Cost by the same amount, leaving
      the total unchanged but for rate. Covered by tests.
- [x] The created Project reads on its page and on מיפוי like CGM 1 and CGM 2.
- [x] Verified in the browser: CGM 3 is created with its savings source still running, and
      the source's later withdrawal arrives as a second leg.
      _Local, 2026-12-13, at 3.326, from Phase 42's CGM 3: the running plan's row was
      disabled ("ממשיכה לחסוך"); the fund, RSU (price 220 → 275 shares, net $30,101), loan
      and other rows were confirmed. CGM 3 opened with 4 legs at $112,972.81; מיפוי read
      איילון 294,000 → 109,000, עברו שנתיים 700 → 425 shares, three sales on the RSU page
      (49 + 71 + 155), CGM 3 at Total Cost beside CGM 1 and CGM 2, and the total moved
      3,488,557 → 3,478,082 ₪ — the loan and the $5,000 gift up, the RSU tax down. The
      plan's משיכה of 10,000 ₪ then arrived as the leg "חיסכון · CGM 3" (+$3,006.61), Total
      Cost $115,979.42, and מיפוי's total stayed 3,478,082 ₪._
