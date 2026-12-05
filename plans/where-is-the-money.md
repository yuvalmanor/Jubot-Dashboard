# Plan: Where Is The Money — מיפוי as a dashboard of current balances

> Source PRD: [docs/prd/where-is-the-money.md](../docs/prd/where-is-the-money.md)
> Continues: [plans/riseup-fill.md](riseup-fill.md). Phase numbering continues from its Phase 35.
> Supporting docs: [CONTEXT.md](../CONTEXT.md), ADRs
> [0004](../docs/adr/0004-framework-free-domain-modules-on-a-zero-cost-stack.md),
> [0005](../docs/adr/0005-illiquid-assets-carry-their-latest-stated-valuation.md),
> [0007](../docs/adr/0007-where-is-the-money-keeps-dated-balances-per-account.md)

The first מיפוי asked the household to take a Snapshot and then fill it in. They opened it
and stopped. This plan replaces it with one page of current balances: click a figure, type
it, done. The dated history needed for net worth and returns builds up underneath, without
the household ever handling it.

---

## Architectural decisions

These hold across every phase. They were settled in the melt of 2026-12-04 and are not
reopened per phase.

### Language

The terms are in `CONTEXT.md`: Where Is The Money (מיפוי), Account, Account Holder (על שם),
Bucket (קבוצה), Asset Class (אפיק), Position, Contribution (הפקדה), Company (חברה), Project,
Total Cost (עלות כוללת), Funding Leg and Valuation. The words "צילום" and "Snapshot" never
appear in the interface.

Labels:

- **Bucket:** נזילות / השקעות / פנסיוני
- **Asset Class:** מזומן / שוק ההון / נדל"ן
- **RSU lines:** "RSU — עברו שנתיים" / "RSU — טרם עברו שנתיים"

### Routes

- The page lives at `/where-is-the-money`, and the home page's מיפוי tile points there.
- `/snapshots` (with its sub-pages) and `/accounts` keep working until Phase 39. From then on
  they redirect to `/where-is-the-money`.
- Editing goes through server actions on that route, behind the existing household
  sign-in. There are no new API routes.

### Schema

All schema changes are idempotent additions. Money is integer minor units with an explicit
currency.

- **`account_balances`**: `account_id`, `on` (date), `amount_minor`, `currency`, and
  `contribution_minor` (nullable). The primary key is `(account_id, on)`, so a second update
  on the same day replaces the first. The table is append-only in practice and is the
  history.
- **`accounts`** gains:
  - `bucket` ∈ `liquid | investments | pension`
  - `asset_class` ∈ `cash | capital_market | real_estate`

  Existing rows are backfilled from `category`:

  | `category` | `bucket` | `asset_class` |
  |---|---|---|
  | liquid | liquid | cash |
  | investments | investments | capital_market |
  | pension | pension | capital_market |
  | property | investments | real_estate |

  - `person_id` becomes nullable: it is the Account Holder, and only personal accounts
    have one.
  - `value_basis` becomes nullable.
  - `category` stays, written as a value derived from Bucket and Asset Class, so the old
    pages keep reading correctly until Phase 39.
- **`position_balances`** (Phase 37): `position_id`, `on`, `amount_minor`. The primary key
  is `(position_id, on)`. An Account with Positions has no rows of its own in
  `account_balances`.
- **`projects`** gains `total_cost_minor` (Phase 37), in the Project's own currency.
- **`standing_contributions`** (Phase 38): `account_id`, `monthly_minor`, `currency`,
  `effective_from`. The primary key is `(account_id, effective_from)`.
- **`fx_rates`** receives Bank of Israel's daily שער יציג.
- **Snapshot tables:** kept, read until Phase 39, and never written again.

### Domain modules

All modules are framework-free (ADR 0004) and tested in isolation:

- **Balance History:** an Account's balance on a date (the latest on or before it, or the
  sum of its Positions), when it was last updated, and its Contributions between two dates.
- **Map View:** the only arithmetic on the page. It takes lines and a rate, and returns
  each line in shekels, the Bucket subtotals, the ₪ / $ split, the Asset Class split with
  and without פנסיוני, and the total. It does not care where a line came from.
- **Line Sources:** the lines nobody types. A Project's line is its latest Valuation, or
  its Total Cost if none has been stated. RSU is two lines.
- **Returns:** change in balance less Contributions, with the rate effect separated.
- **Restatement Adapter:** builds the existing Snapshot shape for a date, so that the
  current analytics run unchanged.
- **Bank of Israel Rate parser.**

### Rates

- **Fetching:** the rate is fetched when the page is read and today's rate is not yet
  stored. There is no scheduler, which keeps to the zero-cost stack.
- **Failure:** if the fetch fails, the page uses the latest stored rate and states its
  date.
- **Which rate a figure uses:** always the rate of the date being read, never the date the
  figure was typed.

---

## Phase 36: The dashboard with typed Accounts

**User stories**: 1–16, 18–21, 24–26, 51, 52

### What to build

The whole page for Accounts that are typed in by hand.

- **Layout:** `/where-is-the-money` lists every open Account under its Bucket, with a
  subtotal for each Bucket and a total in shekels at the top.
- **Each line shows:**
  - the name;
  - the Account Holder, if there is one;
  - the balance in its own currency, and in shekels if it is held in dollars;
  - how long ago it was last updated.

  A line not updated for 90 days is greyed out.
- **Updating a balance:** click the figure, type, and press Enter to save or Escape to
  cancel. It writes today's row in `account_balances`.
- **Adding an Account:** "+ חשבון" at the foot of each Bucket opens a form with name,
  currency, Asset Class, Account Holder (optional) and the current amount. The Bucket is
  the one where the button was clicked.
- **Managing an Account:** close it, rename it, or change its Asset Class.
- **Rate:** the USD/ILS rate comes from Bank of Israel, fetched on read. Its value and date
  appear beside the total, with a notice when the page is falling back to an older rate.
- **Breakdowns:** below the total, the ₪ / $ split, the Bucket split, and the Asset Class
  split with a "כולל פנסיוני" toggle.
- **Old pages:** they stay as they are. The home tile now points to the new page.

### Acceptance criteria

- [x] The schema additions for this phase exist and are idempotent: `account_balances`,
      `bucket` and `asset_class` with their backfill, nullable `person_id` and
      `value_basis`, and the derived `category`.
- [x] Balance History returns the latest balance on or before a date, gives no balance
      after an Account closes, and reports staleness at 90 days. Each is covered by tests.
- [x] Map View produces the Bucket subtotals, the ₪ / $ split and the Asset Class split
      with and without פנסיוני. A Mercury Account (Bucket נזילות, Asset Class נדל"ן) is
      counted in both places correctly. All of this is covered by tests.
- [x] The Bank of Israel parser reads a well-formed response, reports a day with no rate,
      and refuses malformed input. Each case is covered by tests.
- [x] Typing a balance and pressing Enter saves it with today's date, and the page shows it
      at once. Escape leaves the balance unchanged.
- [x] A second update on the same day replaces the first.
- [x] An Account added from a Bucket's "+ חשבון" appears in that Bucket with its amount.
      The only fields required are name, currency, Asset Class and amount.
- [x] Closing an Account removes it from the page but keeps its history. Renaming an
      Account and changing its Asset Class are both reflected at once.
- [x] Every dollar figure shows its shekel value at the stored rate, and the rate's date is
      visible beside the total.
- [x] When the rate fetch fails, the page shows the last stored rate together with its
      date.
- [x] Nothing on the page mentions "צילום", Value Basis or Earmarks.
- [x] The page is verified in the browser: an ILS Account and a USD Account are added,
      updated and closed, and the four views read correctly.

---

## Phase 37: Lines that open, and lines from elsewhere

**User stories**: 27–41

### What to build

This phase completes what the page holds.

- **Positions:**
  - Opening an investment Account shows its Positions (for example ACWI, FTSE and
    "מזומן" in פסגות), each with an amount typed in place into `position_balances`.
  - The Account's balance is the sum of its Positions, and its own figure is no longer
    editable.
  - Positions can be added and removed.
- **Projects:**
  - CGM 1, CGM 2 and Meteor each appear as a line under השקעות / נדל"ן.
  - A Project's line shows its Total Cost, typed once on the Project, or its latest
    Valuation with the source beside it once one has been stated.
  - Opening the line shows the Total Cost and the Funding Legs:
    - a converted-shekels leg at its fixed shekel cost;
    - a dollars-from-the-start leg in dollars, with today's shekel value.
- **RSU:**
  - Two lines arrive from the RSU page: "עברו שנתיים" and "טרם עברו שנתיים". Each is the
    USD value of Qualified or Unqualified shares at the latest recorded share price.
  - They are available for the current date only. (Phase 39, decided 2026-12-05: the
    history reads a past date's RSU as the shares held then at the latest vest or sale
    price recorded by then.)
  - The 24-month rule is the RSU page's own business and is not changed here.
- **Shared rule:** all three are lines like any other to Map View, so they count in every
  total and every split.

### Acceptance criteria

- [x] `position_balances` and `projects.total_cost_minor` exist and are idempotent.
- [x] Balance History sums Positions into an Account's balance and refuses a balance update
      on an Account that has Positions. Both are covered by tests.
- [x] Line Sources gives a Project's Total Cost before any Valuation, and its latest
      Valuation with the source label afterwards. This is covered by tests.
- [x] Line Sources gives two RSU lines from a position that holds both Qualified and
      Unqualified shares. This is covered by tests.
- [x] Map View combines typed, Project and RSU lines into a single total and into every
      split. This is covered by tests.
- [x] Positions are hidden until their Account is opened. An Account whose cash is held as
      a "מזומן" Position totals correctly.
- [x] CGM 1 opens to show $35,000 (from 109,800₪ at 3.14, a fixed shekel cost) and $69,000
      of RSU (its shekel value floating with the rate). The leg reads as $34,968.15, which
      is 109,800₪ ÷ 3.14. The $35,000 above is the rounded worked example (decided
      2026-12-05).
- [x] No Project figure is counted twice. The money the Legs brought beyond the Total Cost
      appears only in the Company's Mercury Account.
- [x] Verified in the browser: a Position is added and updated, a Project line is opened,
      and both RSU lines appear in the totals.

---

## Phase 38: Contributions and returns

**User stories**: 17, 22, 23, 42–47

### What to build

The page can now tell money put in apart from money earned.

- **Contributions:**
  - Pension and קרן השתלמות Accounts carry a standing monthly Contribution. It is asked
    for when the Account is added, and can be changed later from an effective date.
  - Any other update can optionally note a "הפקדה" — how much of it was money put in.
  - The RSU page's vests and sales count as Contributions to the RSU lines.
- **Returns view:** pick two dates and see, per Account, per Asset Class and in total:
  - the change in balance;
  - the Contributions;
  - the return;
  - for dollar figures, the share of the shekel change that came from the rate rather than
    the market.

### Acceptance criteria

- [x] `standing_contributions` exists and is idempotent.
- [x] Balance History adds up Contributions over a date range, including standing monthly
      amounts cut at both ends of the range and an amount that changes mid-range. This is
      covered by tests.
- [x] Returns subtracts Contributions and separates the rate effect on dollar Accounts. An
      Account opened between the two dates is handled. An RSU vest does not read as return.
      All of this is covered by tests.
- [x] Adding a pension Account asks for its monthly Contribution, and changing it takes
      effect from the date given.
- [x] An update with a "הפקדה" stores the Contribution beside the balance.
- [x] Verified in the browser: a pension with a standing Contribution shows a return below
      its raw growth.

---

## Phase 39: History feeds the app, and the old מיפוי retires

**User stories**: 48–50, 53–55

### What to build

- **The rest of the app reads the new history.** The Restatement Adapter builds a
  Snapshot-shaped restatement for any date from Balance History, Line Sources and that
  date's rate. שווי נטו, the Annual Review and the מאזן reconciliation switch to it, and
  their own logic stays unchanged.
- **History start:** it begins with the first typed balance. Nothing is migrated from the
  old Snapshot tables.
- **The old מיפוי retires:**
  - The Snapshot list, the Snapshot detail page, the comparison page and the separate
    accounts page are removed.
  - Their routes redirect to `/where-is-the-money`.
  - "צילום" and "Snapshot" disappear from every screen.
  - Their data stays in the database, untouched.

### Acceptance criteria

- [x] The Restatement Adapter, for a given date, reproduces each Account's balance as of
      that date, at that date's rate. A balance typed in March and read in June converts at
      June's rate. This is covered by tests.
- [x] The derived old category (liquid / investments / pension / property) is right for
      every Bucket and Asset Class pair. This is covered by tests.
- [x] שווי נטו, the Annual Review and the reconciliation render from the new history with
      no change to their analytics.
- [x] `/snapshots`, its sub-pages and `/accounts` redirect to `/where-is-the-money`. No
      navigation links to them remain.
- [x] No screen contains "צילום" or "Snapshot".
- [x] The Snapshot tables and their rows are still present and unmodified.
- [x] Verified in the browser: שווי נטו shows a trajectory built from balances typed on the
      new page.
