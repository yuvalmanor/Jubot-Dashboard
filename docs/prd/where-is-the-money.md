# PRD: Where Is The Money — מיפוי rebuilt as a dashboard of current balances

Feature: `where-is-the-money`

## Problem Statement

מיפוי exists to answer one question: where is our money, and how much is in each place. The
first implementation answered it through Snapshots. A Snapshot is a dated restatement of
every Account, and the household has to "take" it before filling it in line by line, on a
page that also carries Value Basis, Positions, Earmarks, free liquid money and a
comparison view. Before a single figure can appear, an Account has to be created on a
separate page with a Value Basis, a category, an asset kind and an opening date.

The household opened it to enter their figures and stopped immediately. They could not
tell how to put anything in. The vision behind it is simple, and the implementation buried
it under concepts that were the system's, not theirs.

The content was also wrong for how they think about their money:

- The Companies' Mercury accounts (CGM ALPHA, CGM BETA) had no clear place.
- Real estate was its own top-level bucket, while the household separates **נזילות /
  השקעות / פנסיוני** by what money is *for*, and separately **שוק ההון / נדל"ן** by what
  it is *in*. The pension sits in both views: it is פנסיוני, and its tracks hold the
  S&P 500.
- There was no way to tell returns from contributions. Pension money comes out of gross
  salary and never shows in the מאזן, so growth in the pension looked like return.

## Solution

מיפוי becomes **Where Is The Money**: one page that shows every place the household's
money sits right now, with its balance, and every dollar figure in shekels beside it.

- **Updating a balance is clicking it and typing.** There is no Snapshot to take, no save
  button and no second page. The date is recorded automatically, and the history builds
  up silently behind the page.
- **Adding an Account happens on the same page.** A "+ חשבון" button at the foot of each
  Bucket opens a small form: name, currency, Asset Class, Account Holder (optional) and the
  current amount. Pension and קרן השתלמות accounts also ask for the monthly Contribution.
- **Some lines are never typed.**
  - RSU arrives from the RSU page as two lines, "עברו שנתיים" and "טרם עברו שנתיים".
  - Each Project shows its Total Cost, or its latest Valuation once one is stated. Opening
    the Project shows its Funding Legs.
- **Positions are hidden until an Account is opened.** An Account with Positions is
  updated through them, and its balance is their sum.
- **Every line shows how long ago it was updated.** A line not updated for 90 days is
  greyed out.
- **The page reads four ways:**
  - the whole;
  - by currency (₪ / $);
  - by Bucket (נזילות / השקעות / פנסיוני);
  - by Asset Class (מזומן / שוק ההון / נדל"ן), with or without the פנסיוני Bucket.
- **Dollars convert at Bank of Israel's שער יציג,** fetched automatically.
- **The history feeds the rest of the app.** שווי נטו, the Annual Review and the מאזן
  reconciliation keep working from it, and returns separate Contributions from growth.

## User Stories

### Seeing where the money is

1. As a household member, I want one page that lists every place our money sits with its current balance, so that I can answer "where is our money and how much" at a glance.
2. As a household member, I want a single total at the top in shekels, so that I know what we hold altogether.
3. As a household member, I want every dollar figure shown in shekels beside it, so that I never have to convert in my head.
4. As a household member, I want the lines grouped into נזילות, השקעות and פנסיוני, so that the page is laid out the way I think about money.
5. As a household member, I want a subtotal for each Bucket, so that I can see how much is liquid, invested and locked in pensions.
6. As a household member, I want a split by currency showing the ₪ total and the $ total, each also in shekels, so that I can see our dollar exposure.
7. As a household member, I want a split by Asset Class into שוק ההון and נדל"ן, so that I can see how our investments divide between the market and real estate.
8. As a household member, I want to toggle the פנסיוני Bucket in and out of the Asset Class split, so that I can see the market share with and without the pension money that also tracks the S&P 500.
9. As a household member, I want the date and value of the exchange rate shown beside the total, so that I know which rate the shekel figures used.
10. As a household member, I want each personal account to show whose name it is in, so that I know who holds and looks after it.
11. As a household member, I want nothing on the page to be split between Yuval and Eden, so that it reflects that everything is ours together.

### Updating

12. As a household member, I want to update a balance by clicking it, typing and pressing Enter, so that keeping the page current takes seconds.
13. As a household member, I want the date of an update recorded automatically, so that I never have to type it.
14. As a household member, I want to update one Account without touching any other, so that I can update each one when its figure reaches me, such as a pension report arriving quarterly.
15. As a household member, I want each line to show how long ago it was updated, so that an old figure looks old.
16. As a household member, I want a line not updated for 90 days to be greyed out, so that stale figures stand out without nagging me.
17. As a household member, I want to optionally note how much of an update was a Contribution, so that money I put in is not counted as return.
18. As a household member, I want a typing error to be correctable by typing over it, so that a mistake costs nothing.

### Accounts

19. As a household member, I want a "+ חשבון" button at the foot of each Bucket, so that I add an Account where it belongs.
20. As a household member, I want adding an Account to ask only for name, currency, Asset Class, Account Holder (optional) and the current amount, so that it takes one short form.
21. As a household member, I want the Bucket to be set by where I clicked "+ חשבון", so that I do not choose it twice.
22. As a household member, I want a pension or קרן השתלמות to ask for its monthly Contribution once, so that its growth is measured net of what my salary puts in.
23. As a household member, I want to change a standing monthly Contribution when it changes, so that returns stay accurate after a raise.
24. As a household member, I want to close an Account I no longer have, so that it leaves the page without erasing its history.
25. As a household member, I want to rename an Account or change its Asset Class, so that the page stays right as things change.
26. As a household member, I want the Companies' Mercury accounts listed under נזילות and counted as נדל"ן, so that they read as cash by Bucket and as real-estate money by Asset Class.

### Positions

27. As a household member, I want to open an investment Account and see its Positions, such as ACWI and FTSE in פסגות, so that I know what we hold inside it.
28. As a household member, I want Positions hidden until I open the Account, so that the page stays readable.
29. As a household member, I want to record an amount for each Position, so that I know how much sits in each index.
30. As a household member, I want an Account with Positions to have its balance computed as their sum, so that I never type the same money twice.
31. As a household member, I want uninvested cash recorded as a Position named "מזומן", so that nothing in the Account goes uncounted.
32. As a household member, I want to add and remove Positions, so that the list follows what I actually hold.

### Real-estate Projects

33. As a household member, I want each Project (CGM 1, CGM 2, Meteor) shown as a line, so that real estate is part of where our money is.
34. As a household member, I want a Project's line to show its Total Cost, one figure covering closing, renovation and everything else, so that it states what went into the property.
35. As a household member, I want to type a Project's Total Cost once, so that I enter it without breaking it into expenses.
36. As a household member, I want a Project's line to show its latest Valuation once one is stated, with its source beside it, so that an appraisal or sponsor report is reflected.
37. As a household member, I want to open a Project and see its Total Cost and Funding Legs, so that I can see how it was funded without crowding the page.
38. As a household member, I want a converted-shekels Funding Leg shown at its fixed shekel cost, and a dollars-from-the-start leg (RSU) shown in dollars with today's shekel value, so that the funding history is stated truthfully.
39. As a household member, I want what the Funding Legs brought beyond the Total Cost counted only in the Company's Mercury account, so that no money is counted twice.

### RSU

40. As a household member, I want RSU shown as two lines, "עברו שנתיים" and "טרם עברו שנתיים", so that I see how much would be taxed at each rate on sale.
41. As a household member, I want the RSU lines to come from the RSU page, so that the holding is maintained in one place.
42. As a household member, I want the RSU page's vests and sales counted as Contributions, so that a vest is not mistaken for return.

### History and returns

43. As a household member, I want every balance update kept with its date without my managing it, so that history builds up while I only keep the page current.
44. As a household member, I want to see the return between two dates for each Account, so that I know which of our money is working.
45. As a household member, I want the return for each Asset Class and for the whole, so that I can tell whether we are on course.
46. As a household member, I want returns to subtract Contributions, including the standing monthly ones, so that salary deposits do not inflate them.
47. As a household member, I want the effect of the exchange rate separated from return on dollar Accounts, so that a strong dollar is not mistaken for good investing.
48. As a household member, I want שווי נטו, the Annual Review and the מאזן reconciliation to keep working from the new history, so that nothing already built is lost.
49. As a household member, I want a figure for a past date to be each Account's latest balance on or before it, converted at that date's rate, so that a balance left alone still shows the dollar moving.
50. As a household member, I want history to start on the day I first type the balances, so that I can begin now and import older history later.

### Rates

51. As a household member, I want the USD/ILS rate fetched daily from Bank of Israel, so that I never have to type it.
52. As a household member, I want the page to say when no current rate could be fetched and which date's rate it is using, so that a failed fetch is never hidden.

### What goes away

53. As a household member, I want the words "צילום" and "Snapshot" gone from the interface, so that nothing asks me to "take" anything.
54. As a household member, I want the separate accounts page, the Snapshot comparison, Earmarks, free liquid money and Value Basis labels gone from מיפוי, so that the page answers its one question.
55. As a household member, I want data entered under the old מיפוי left in the database untouched, so that nothing is lost if I want it back.

## Implementation Decisions

### Domain language

The new terms are recorded in `CONTEXT.md`: Where Is The Money (מיפוי), Bucket (קבוצה), Asset
Class (אפיק), Contribution (הפקדה), Account Holder (על שם), Company (חברה) and Total Cost
(עלות כוללת). Position now carries an amount. Funding Leg distinguishes converted shekels
from dollars from the start. The architectural decision is
[ADR 0007](../adr/0007-where-is-the-money-keeps-dated-balances-per-account.md). ADR 0005
(latest stated Valuation) governs Project lines, and ADR 0004 (framework-free domain modules,
zero-cost stack) governs module boundaries and the rate fetch.

### Modules

**Balance History** (new, domain). Owns Accounts in their new shape and the dated record
beneath them.

- **Account:** name, currency, Bucket, Asset Class, optional Account Holder, opened and
  closed dates.
- **Balance update:** Account, date, amount, and an optional Contribution.
- **Position update:** Position, date, amount.
- **Standing Contribution:** Account, monthly amount, effective-from date.
- **Interface:**
  - the balance of an Account on a date: its latest update on or before that date, or the
    sum of its Positions' latest updates when it has Positions;
  - when the Account was last updated, and whether that is past the 90-day threshold;
  - its Contributions between two dates, including every standing monthly amount that fell
    in the range.
- **Invariants:**
  - An Account with Positions accepts no balance update of its own.
  - Asset Class belongs to the Account, never to a Position.
  - A closed Account has no balance after it closed.

**Map View** (new, domain). Takes the lines for one date and the rate for that date, and
returns everything the page shows:

- each line in its native currency and in shekels;
- subtotals by Bucket;
- the ₪ / $ split;
- the Asset Class split, computed both with and without the פנסיוני Bucket;
- the overall total.

A line can come from a typed Account, a Project or the RSU page, and Map View does not care
which. It is the only place the page's arithmetic lives.

**Returns** (new, domain). For two dates, gives per Account, per Asset Class and in total:
the change in balance, the Contributions, the return (change less Contributions) and, for
dollar figures, the share of the shekel change due to the rate moving.

**Line Sources** (modified, domain). Two producers of lines nobody types:

- **Project line.** The latest Valuation on or before the date, with its source label;
  otherwise the Total Cost. Asset Class נדל"ן, Bucket השקעות, the Project's currency.
- **RSU lines.** Two lines in USD from the RSU position, as Qualified and Unqualified
  value at the latest recorded share price, labelled "עברו שנתיים" / "טרם עברו שנתיים".
  The RSU page's vests and sales are exposed as Contributions. In this feature they are
  available for the current date only. Past-date figures, and the grant-versus-vest rule
  for the 24 months, belong to separate RSU work.

**Restatement Adapter** (new, domain). Builds the existing Snapshot shape for any date from
Balance History, Line Sources and that date's rate, so that שווי נטו analytics, the Annual
Review and the מאזן reconciliation keep their current interfaces. The old asset category
they key on is derived, never stored:

- נזילות → liquid;
- פנסיוני → pension;
- השקעות with שוק ההון → investments;
- השקעות with נדל"ן → property.

Moving those screens onto Bucket and Asset Class natively is a later change.

**Bank of Israel Rate** (new). A domain parser turns Bank of Israel's public שער יציג
response into a dated USD/ILS rate. A thin adapter stores it in the existing rate table.
There is no scheduler: when the page is read and no rate is stored for today, it fetches
one. If the fetch fails, the page uses the latest stored rate and says which date that is.
Every figure is converted at the rate of the date being read, never the date it was typed.

**Projects** (modified). A Project gains a Total Cost: one typed figure in the Project's
currency. מיפוי ignores the Pot and its Expenses. Whether they stay at all is set aside.

### Schema

- New table of balance updates: Account, date, amount and currency in minor units, optional
  Contribution in minor units. One row per Account per date; a second update on the same day
  replaces the first.
- New table of Position updates: Position, date, amount in minor units, on the same
  one-per-day rule.
- New table of standing Contributions: Account, monthly amount, effective-from date.
- On accounts:
  - Bucket and Asset Class are added, as closed sets, and replace category.
  - The Person reference becomes an optional Account Holder.
  - Value Basis is no longer required.
  - Existing rows are mapped from their old category: liquid → נזילות/מזומן, investments →
    השקעות/שוק ההון, pension → פנסיוני/שוק ההון, property → השקעות/נדל"ן.
- On projects: a Total Cost amount and currency.
- Snapshot tables are kept and no longer written. Nothing is migrated out of them.
- As everywhere else, money is integer minor units with an explicit currency, and schema
  changes are idempotent additions.

### Interface

- The מיפוי page is rebuilt.
- The Snapshot list, the Snapshot detail page, the comparison page and the separate
  accounts page are removed from navigation and routes.
- The home page tile's note changes to describe the dashboard.
- Inline editing uses server actions. Pressing Enter commits, and Escape cancels.
- Expanding a row reveals its Positions, or a Project's Total Cost and Funding Legs.

## Testing Decisions

A good test exercises a module through its public interface with realistic household
figures, and asserts on what a reader would see: a balance, a subtotal, a return. It never
asserts on internal structure. Tests are plain Vitest over pure domain functions, with no
database and no framework, as in the existing snapshot, projects, net-worth and RSU tests.

Tested modules:

- **Balance History:**
  - latest-on-or-before;
  - Positions summing into a balance;
  - a balance update refused on an Account with Positions;
  - closed Accounts;
  - staleness at 90 days;
  - Contributions over a range that cuts a standing monthly amount at both ends, and one
    whose monthly amount changes mid-range.
- **Map View:**
  - Bucket subtotals;
  - the ₪ / $ split;
  - the Asset Class split with and without פנסיוני;
  - Mercury counted under נזילות by Bucket and נדל"ן by Asset Class;
  - lines from every source combining into one total.
- **Returns:**
  - Contributions subtracted;
  - the rate effect separated on dollar Accounts;
  - an Account opened between the two dates;
  - an RSU vest not reading as return.
- **Line Sources:**
  - Total Cost before any Valuation, then the latest Valuation with its source;
  - the two RSU lines from a position with both Qualified and Unqualified shares.
- **Restatement Adapter:**
  - a restatement for a date matches what the old analytics expect;
  - the derived category mapping;
  - a balance typed in March and read in June converts at June's rate.
- **Bank of Israel Rate parser:**
  - a well-formed response;
  - a response with no rate for the day;
  - malformed input refused.

The database adapters and pages are not unit-tested, as elsewhere in the project. They are
verified in the browser against a local database with a minted session (see the README).

## Out of Scope

- Pulling balances from RiseUp or any bank. Every balance is typed by hand for now.
- Importing past מיפוי history from the household's sheet. This is a separate task.
- The 24-month rule (from grant or from vest) and past-date RSU figures. These belong to
  the RSU work.
- The Pot and Project Expenses, and whether they remain.
- Moving שווי נטו, allocation targets, concentration and the Annual Review onto Bucket and
  Asset Class natively, beyond the derived mapping.
- Earmarks, free liquid money, Value Basis labels and Snapshot comparison. The data stays;
  the screens go.
- A per-Person split of anything.

## Further Notes

- Every balance on the page is a fact with a date, and the history exists for one reason:
  to answer "are we on course" later. A balance not updated is never interpolated. It reads
  its last figure, greyed once past 90 days.
- CGM 1 is the worked example for Funding Legs. It had $35,000 from 109,800₪ converted at
  3.14, and $69,000 of Eden's RSU. Its capital is $104,000. The 3.29 beside the RSU leg in
  the sheet is that day's rate, not a cost.
- At launch the expected Accounts are:
  - עו"ש for Yuval and Eden;
  - Mercury for CGM ALPHA and CGM BETA;
  - פסגות with its Positions;
  - pension and קרן השתלמות for each of them.

  The Projects are CGM 1, CGM 2 and Meteor, and RSU comes from the RSU page.
