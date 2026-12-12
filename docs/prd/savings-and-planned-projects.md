# PRD: Savings and Planned Projects — חסכונות, and the לוח תכנון rebuilt inside פרויקטים

Feature: `savings-and-planned-projects`

## Problem Statement

Every month the household saves part of its income and spreads it across several places: a
short-term goal (a car, moving flat), the emergency fund, the brokerage account, the next
real-estate Project. The money physically moves from Yuval's עו"ש into money-market funds
and index funds. Jubot has no place for any of this:

- There is no way to say "we are saving 120,000₪ for a car over 6 months" and see, each
  month, that 4 of 6 months have passed and 90,000₪ of 120,000₪ is in.
- A money-market fund holds money for more than one purpose — half of it is the car, half
  is the emergency fund — and one purpose is spread over more than one fund. Nothing shows
  what a fund is made of, or what a purpose is spread across. The one concept that tried,
  Earmark, hangs off a single Account and lives only in the old planning code.
- Recording a monthly deposit to the brokerage account means typing new balances by hand on
  מיפוי, for every index fund, and remembering the עו"ש too. A Contribution today is only a
  note beside a balance someone typed; it moves nothing.
- On מיפוי all the money-market funds are one line, "קרנות כספיות סה"כ", so a fund cannot
  even be named.

The לוח תכנון was meant to plan the next Project — another home in the US, a stake in
Meteor — and to say where its money would come from. The household finds it unusable: no
logical flow, cluttered, and buried in text. Scenarios, comparisons and patterns answer
questions nobody is asking. What they actually want is short: how much does this Project
need, where will each part of it come from (an RSU sale, a loan, money already sitting in a
fund, money we will save over the next months), how much is still missing — and when the
money is ready, turn the plan into a real Project without typing it all again.

## Solution

Two connected pieces, built on one shared object.

**חסכונות** is a new page. Its unit is the **Savings Plan** (תוכנית חיסכון): a name, a monthly
amount, an optional target, an optional number of months, and the Accounts its money goes
into. A car fund, the emergency fund, the monthly brokerage deposit and "save 10,000₪ a
month for CGM 3" are all Savings Plans; a plan without a target simply reads as "deposited
so far" instead of "X of Y".

Money a plan has put into a fund is that plan's **Earmark** (ייעוד) in the fund. A fund shows
as one bar split into its Earmarks, plus whatever is **פנוי** (unassigned — interest lands
here) or **חסר** (the balance fell below what is earmarked).

The page opens on **החודש**, the monthly ritual, in two steps:

1. Update Yuval's עו"ש balance — before the transfers.
2. Mark each plan's deposit. Its amount is already filled in. One tap does everything: the
   fund (or, for the brokerage account, each index fund the household types an amount for)
   goes up on מיפוי, the עו"ש goes down by the same amount, the deposit is recorded as a
   Contribution, and the plan advances.

Above the list: what the מאזן says was saved this month, what is planned, and what is left
in the עו"ש. A deposit marked by mistake this month is undone with one tap.

When a plan reaches its target or its last month it reads "הושלם" and leaves החודש. Spending
the money is a **משיכה** (withdrawal) from the plan's card: the funds are pre-filled from its
Earmarks, balances go down on מיפוי, and whatever is left over returns to פנוי.

**פרויקטים ונכסים** gains a "בתכנון" section above the existing Projects, and the לוח תכנון
page is deleted along with everything in it. A **Planned Project** (פרויקט בתכנון) has a
required amount in its own currency and a list of **Funding Sources** (מקורות מימון), each in
its own currency: a Savings Plan, a withdrawal from a fund, an RSU sale, a loan, or other.
Shekel sources read in the Project's currency at today's שער יציג, so the page shows three
numbers — needed, covered, missing — and one bar coloured by source. A Savings Plan source
*is* a Savings Plan: it appears on חסכונות and in החודש like any other.

**צור פרויקט** is available at any time (with a warning while something is missing). It opens
one confirmation screen with a row per ready source, pre-filled with the actual amount, date
and rate. Confirming turns each into a Funding Leg at its real rate, moves the balances on
מיפוי, and records an RSU sale on the RSU page. A Savings Plan still running stays linked to
the now-existing Project; when it is withdrawn later, the withdrawal becomes one more Funding
Leg.

## User Stories

### Savings Plans

1. As the household, I want to create a Savings Plan with a name, a monthly amount and one or more funds, so that a monthly intention has a home.
2. As the household, I want to give a plan an optional target amount, so that I can see how much of it is saved.
3. As the household, I want to give a plan an optional number of months, so that I can see how far into it we are.
4. As the household, I want a plan with neither a target nor a period, so that an open-ended monthly deposit (the brokerage account) is a plan like any other.
5. As the household, I want a plan card to read "90,000 / 120,000 · חודש 4 מתוך 6" with a progress bar, so that progress is readable at a glance.
6. As the household, I want a plan without a target to read "הופקדו 140,000 מאז 1.25" with a small cumulative line, so that I see how much has gone in over time.
7. As the household, I want a plan with a period to show how far behind its planned pace it is, so that a skipped month is visible without being silently rolled into the next one.
8. As the household, I want to edit a plan's monthly amount, target, period or funds at any time, so that the plan follows our life, with past deposits left exactly as recorded.
9. As the household, I want a plan to start in the month it was created, so that "month 1" means something without asking me.
10. As the household, I want to give a new plan an opening figure — money already deposited before Jubot — and, for a plan without a target, the month it really began, so that the emergency fund and the brokerage plan start from the truth on day one.
11. As the household, I want a plan to read "הושלם" when it reaches its target or its last month, whichever is first, and leave החודש, so that finished plans stop asking for money.
12. As the household, I want a plan whose period ended short of its target to read "הסתיים · 100,000 מתוך 120,000" and offer to extend it or withdraw it, so that an unfinished plan is a choice, not a silent state.
13. As the household, I want a plan's page to list every deposit and withdrawal with its date, fund and amount, so that I can see its history.
14. As the household, I want a plan's money split across funds to show per fund under its card ("50,000 מגדל · 40,000 הראל"), so that I know where a goal's money actually sits.
15. As the household, I want a plan linked to a Planned Project to carry a "פרויקט" tag, so that I can tell project savings from household goals.

### Funds and Earmarks

16. As the household, I want each money-market fund to be its own Account on מיפוי, so that I can name the fund my money sits in.
17. As the household, I want "קרנות כספיות סה"כ" split into one Account per fund with each fund's balance on the split date, and the total's history kept as it was, so that nothing in the past is rewritten.
18. As the household, I want every fund on חסכונות shown as one bar split into its Earmarks and פנוי, so that I see what each fund is made of.
19. As the household, I want the same bar when I open a fund on מיפוי, so that a fund's breakdown is the same wherever I look.
20. As the household, I want interest and growth in a fund to show as פנוי rather than be spread across Earmarks, so that a plan's "saved" moves only when we deposit.
21. As the household, I want to assign a fund's פנוי to a plan in one tap, so that growth can count toward a goal when I choose.
22. As the household, I want a fund whose balance fell below its Earmarks to read "חסר", so that an underfunded fund is never hidden by a silent proportional split.
23. As the household, I want money a Planned Project will draw from a fund shown as that Project's Earmark in the fund, so that it no longer looks פנוי.

### The monthly ritual (החודש)

24. As Yuval, I want החודש to open with my עו"ש balance and an "update" field, so that I record it before the transfers, as I always do.
25. As Yuval, I want deposits greyed and refused ("עדכן קודם את העו"ש") until the עו"ש has been updated this month, so that the order cannot be got wrong by accident.
26. As Yuval, I want an עו"ש update made on מיפוי this month to count as done, so that I am never asked twice.
27. As the household, I want one row per active plan with its monthly amount already filled in, so that a normal month is a series of taps.
28. As the household, I want to change a row's amount before confirming without changing the plan, so that an unusual month is easy.
29. As the household, I want to choose which of the plan's funds a deposit goes into, defaulting to the last fund used, so that a plan spread over funds still takes no thought in a normal month.
30. As the household, I want one tap on a deposit to raise the fund on מיפוי, lower my עו"ש by the same amount, record a Contribution and advance the plan, so that I record a transfer exactly once.
31. As the household, I want to see "עו"ש 42,000 → 37,000" on a confirmed deposit, so that I see what the tap changed.
32. As the household, I want the brokerage row to open into one field per index fund (Position) in the Account, empty, with last month's amount in grey as a hint, so that I type exact amounts into the index funds I actually bought.
33. As the household, I want the brokerage row to show what I typed against the plan's monthly total ("8,000 מתוך 10,000"), so that I see whether I met the plan.
34. As the household, I want to add a new index fund from that row, so that a first purchase needs no trip to מיפוי.
35. As the household, I want a "confirm all" button, so that a month where everything went to plan takes one tap.
36. As the household, I want the top of החודש to show what the מאזן says we saved this month, what is planned and what is left in the עו"ש, so that I can see whether the plan fits the month.
37. As the household, I want "המאזן עוד לא מלא" in place of a number when the month's מאזן is incomplete, and never to be blocked by it, so that the ritual does not wait on the ledger.
38. As the household, I want to undo a deposit marked this month in one tap, restoring the fund, the עו"ש and the plan, so that a slip costs nothing.
39. As the household, I want a past month's deposits corrected by hand (a balance on מיפוי, the plan's history) rather than undone, so that last month's figures do not shift under the returns.

### Withdrawals

40. As the household, I want "משיכה" on a plan's card to pre-fill each fund from the plan's Earmarks, editable, so that spending the car money is one screen.
41. As the household, I want a withdrawal to lower each fund on מיפוי and release the Earmarks, so that מיפוי stays true.
42. As the household, I want what a withdrawal leaves behind to return to פנוי, so that a car that cost 110,000 out of 120,000 leaves 10,000 visibly free.
43. As the household, I want a withdrawn plan to move to an archive, so that the list stays about what is current.
44. As the household, I want a plan linked to a Planned Project to have no משיכה on its card until צור פרויקט, so that project money is spent only through the Project.

### Planned Projects

45. As the household, I want the לוח תכנון page gone and a "בתכנון" section at the top of פרויקטים ונכסים, so that planning and owning a Project are one place.
46. As the household, I want to create a Planned Project with a name and a required amount in its own currency, so that I can start planning with one number.
47. As the household, I want to add Funding Sources of five kinds — Savings Plan, withdrawal from a fund, RSU sale, loan, other — so that every way we fund a Project fits.
48. As the household, I want each Funding Source in its own currency, so that a shekel loan and a dollar RSU sale are entered as they are.
49. As the household, I want every source not in the Project's currency shown in it at today's שער יציג, marked "לפי שער היום", so that covered and missing are comparable while planning.
50. As the household, I want three numbers at the top — needed, covered, missing — and one bar coloured by source, so that the state of the funding is readable without text.
51. As the household, I want a Savings Plan source ("10,000 × 5 months") to create a real Savings Plan linked to the Project, so that its deposits happen in החודש like any other.
52. As the household, I want the Planned Project to show how much of a Savings Plan source has been saved so far, so that I see it fill.
53. As the household, I want a fund-withdrawal source to place an Earmark on the fund for the Project, so that the money is promised and visible as such.
54. As the household, I want an RSU source to name one of the two RSU lines on מיפוי — "עברו שנתיים" by default, or "טרם עברו שנתיים" — and an amount up to that line's value, read after that line's tax, so that the sale is planned from what we actually hold.
55. As the household, I want a loan source with a lender and an amount, so that borrowed money is part of the plan.
56. As the household, I want to edit a Planned Project and its sources at any time, so that a plan is a draft I can return to.

### Creating the Project (צור פרויקט)

57. As the household, I want "צור פרויקט" available at any time, with a warning while something is missing, so that the plan never blocks a decision.
58. As the household, I want one confirmation screen with a row per ready source, pre-filled with amount, date and rate, so that turning the plan into a Project is one review, not a retyping.
59. As the household, I want each confirmed fund or Savings Plan source to lower the fund on מיפוי, release its Earmark and become a Funding Leg ("converted shekels") at the rate I confirm, so that the Project's shekel cost is fixed forever, as for CGM 1.
60. As the household, I want a confirmed RSU source to ask for the actual sale price, propose the shares from the line I chose that raise the planned amount (editable), record the sale on the RSU page lot by lot, and become a "dollars from the start" Funding Leg, so that the RSU lines on מיפוי go down by themselves.
61. As the household, I want a confirmed loan source to become a Funding Leg, so that the Project's capital is complete.
62. As the household, I want sources that are not ready to be left out, and a running Savings Plan to stay linked to the created Project, so that a down payment can go out before the rest is saved.
63. As the household, I want a later withdrawal of a linked Savings Plan to add a Funding Leg to the Project and raise its Total Cost by the same amount, so that the Project's capital grows as the money arrives and nothing disappears from מיפוי.
64. As the household, I want the new Project's Total Cost pre-filled with the sum of the Funding Legs confirmed so far and editable, so that מיפוי never counts money that is still sitting in a fund.
65. As the household, I want a Planned Project to appear nowhere on מיפוי, שווי נטו or the Annual Review, so that a plan never inflates what we own.
66. As the household, I want the created Project to move from "בתכנון" to the existing Projects, so that it reads like CGM 1 and CGM 2 from then on.

### What goes away

67. As the household, I want Scenarios, Funding Plans, the comparison page, patterns and scenario deal terms removed with their stored data, so that nothing of the old לוח תכנון remains to confuse.
68. As the household, I want the old snapshot-era Earmarks replaced by the new ones, so that "ייעוד" means one thing.

## Implementation Decisions

### Domain language

- **Savings Plan** (תוכנית חיסכון) is the new unit. **Saving** (חיסכון) keeps its meaning — `הכנסות − הוצאות`, computed, never entered — and appears in החודש as "נחסך לפי המאזן".
- **Earmark** (ייעוד) is redefined: a Savings Plan's or a Planned Project's claim on money inside one Account. One owner per Account per Earmark; a plan spread over funds holds one Earmark per fund. It can be underfunded.
- **פנוי** is an Account's balance less its Earmarks, when positive; **חסר** is the shortfall when negative. Neither is stored.
- **Deposit** (הפקדה) is the act of moving money from the עו"ש into a plan's Account. It writes Contributions; "Contribution" keeps its meaning.
- **Withdrawal** (משיכה) is the reverse, releasing Earmarks.
- **Planned Project** (פרויקט בתכנון) is a Project before צור פרויקט. **Funding Source** (מקור מימון) is the future-tense Funding Leg: kind, amount, own currency, no rate. Funding Leg is unchanged.
- **Scenario**, **Funding Plan** and scenario **Deal Terms** leave the glossary. Project Deal Terms stay.
- The source Account of every Deposit is Yuval's עו"ש. It is configured once, not chosen per plan.

### Modules

Domain modules stay framework-free (ADR 0004). Each is a deep module: a small interface over the rules, with persistence and pages outside it.

1. **Savings Plan.** Builds and validates a plan (name, monthly amount, currency, optional target, optional months, start month, Accounts, optional linked Planned Project). From the plan and its movements it answers: saved so far, per-Account split, month n of m, pace shortfall, status (`active`, `completed`, `ended_short`, `archived`), and the cumulative-deposit series for a plan without a target. Completion is target reached or last month passed, whichever is first.
2. **Earmarks.** Given an Account's balance and its Earmarks, returns the breakdown: each Earmark, פנוי or חסר. Assigning פנוי to a plan, and releasing an Earmark on withdrawal, are functions over this breakdown that refuse to assign more than is פנוי.
3. **Deposit.** One function takes the plan, the target Account (or, for an Account with Positions, an amount per Position), the amounts, the date, and the current balances of the target Account and the עו"ש. It returns, as one value, every change: the target's new balance (or new Position amounts) with the Contribution noted, the עו"ש's new balance, and the Earmark increment (none for an Account with Positions — a brokerage Account is not split into Earmarks). Undo takes a recorded Deposit and returns the inverse, and is refused for a Deposit outside the current month. A guard says whether the עו"ש has been updated this month. A Deposit is refused until the עו"ש has a balance dated this month. Its Contributions are paired: +X on the fund (or split across Positions) and −X on the עו"ש, so the whole's return on מיפוי does not read a transfer as a loss. "Confirm all" confirms every row with an amount and skips a brokerage row with nothing typed. The invariant this module owns: a Deposit and its undo each leave the household total on מיפוי unchanged. A Deposit never writes an Entry, so the מאזן and its Saving are untouched.
4. **Withdrawal.** Takes a plan, an amount per Account (pre-filled from its Earmarks), and the balances; returns new balances and released Earmarks. What the withdrawal leaves in an Earmark is released to פנוי. Each fund's new balance carries a negative Contribution, so the withdrawal never reads as a loss in returns (Contributions are already "money put in, less money taken out"). A withdrawal of a plan linked to an existing Project also returns the Funding Leg it becomes. A plan linked to a Planned Project cannot be withdrawn on its own.
5. **The month (החודש).** A read model: the עו"ש step's state, one row per active plan with its default amount and default Account, the planned total, Saving for the month read from the Ledger (or "incomplete" from the month's completeness, as the old scenario code did), and what is left in the עו"ש after this month's Deposits.
6. **Planned Project.** Required amount in the Project's currency; Funding Sources of kind `savings_plan`, `fund_withdrawal`, `rsu_sale`, `loan`, `other`, each in its own currency. Coverage and gap at a rate that is handed in and named (today's שער יציג), never an implicit one. An RSU source names a מיפוי RSU line (`qualified` by default, or `unqualified`) and an amount up to that line's value. The line is gross (shares × price), so the source's net is the amount less that line's tax rate, applied once.
7. **Create Project.** Takes a Planned Project, the subset of sources confirmed ready, and per source the actual amount, date and rate (and shares and price for RSU). It returns, as one value: the Project, its Funding Legs, the balance changes on מיפוי (each with a negative Contribution), the released Earmarks, and the RSU sale. A sale row belongs to one vest, so the RSU sale is split across lots. The existing lot selector takes a money target, not shares, and chooses across the whole position. It is reused unchanged on a position narrowed to the chosen line's lots (a new, small function), with the source's amount as the target and the confirmed price. It proposes the shares; the household may edit the count, and each lot's part is recorded as one sale through the same check the RSU page's sale action uses. Unconfirmed sources stay; a linked Savings Plan stays linked. Total Cost defaults to the sum of the confirmed Funding Legs in the Project's currency. A later withdrawal of a linked plan adds a Funding Leg and raises Total Cost by the same amount, so the money leaving the fund arrives on the Project's line. If a Valuation is already stated, מיפוי keeps reading it, and the Project shows a short hint to state a new one.
8. **Money-market split.** Close "קרנות כספיות סה"כ" on the split date and open one Account per fund with its balance on that day, through the existing create/close Account flow on מיפוי if it covers this, otherwise a one-off script. History is not rewritten.

### Schema

- New `savings_plans`: name, monthly amount and currency, optional target, optional months, start month, optional `planned_project`/`project` link, archived date.
- New `savings_plan_accounts`: the Accounts a plan may deposit into, and the default one.
- `earmarks` is replaced: an Earmark belongs to an Account and to exactly one owner (a Savings Plan or a Project). A Savings Plan's Earmark is derived from its movements in that Account, never typed. A Planned Project's Earmark is its fund-withdrawal source's amount. The old table has one consumer, the לוח תכנון, which is deleted.
- New `savings_movements`: one row per Deposit, Withdrawal, assignment of פנוי, release, or opening figure per Account, signed and dated, with an optional per-Position breakdown. An assignment moves no balance; it only grows an Earmark. A release (what a Withdrawal leaves behind) moves no balance; it only shrinks the Earmark to zero, so the derived Earmark is right. An opening figure moves no balance either: it lets a plan created today start from money already deposited before Jubot (an Earmark for a goal, "deposited since" for a plan without a target).
- Same-day rows, exactly: a balance row is one per Account per day. A Deposit on a day that already has a row (the עו"ש typed minutes earlier, or a second plan into the same fund) adds X to both its amount and its `contribution_minor` (−X on the עו"ש). Undo subtracts the same. If a later-dated row exists for that Account, the later typed balance is the truth: undo removes only the Contribution and the Earmark, not the amount.
- A Contribution can be negative. `recordBalance` refuses a negative Contribution today and must accept one; returns already reads Contributions as "money put in, less money taken out".
- New `planned_projects`: name, currency, required amount, and the Project it became (null until צור פרויקט). A separate table rather than a status on `projects`, so that מיפוי, שווי נטו, the Annual Review and every other reader of `projects` stay untouched and cannot show a plan by mistake. A created Planned Project stays as the record of the plan; the Project page and "בתכנון" read it no further.
- New `funding_sources` on a Planned Project: kind, amount, currency, and per kind the Account, Savings Plan, RSU line or lender.
- A Savings Plan links to a Planned Project, and after צור פרויקט also to the Project, so that a later withdrawal knows which Project to add its Funding Leg to.
- Deleting a Planned Project releases its fund Earmarks to פנוי, and its linked Savings Plans become ordinary plans, keeping their money.
- Dropped: `scenarios`, `funding_plans`, `funding_plan_sources`, `scenario_allocations`, `scenario_patterns`, `scenario_deal_terms`, `funding_plan_executions`, with their data.
- Balance rows written by a Deposit go into the existing `account_balances` / `position_balances` with `contribution_minor` set. One row per Account per day still holds: a Deposit on a day that already has a balance row (the עו"ש typed minutes earlier) adjusts that row instead of adding a second.

### Interface

- `/savings` (חסכונות): החודש at the top, then plan cards, then "לפי קרן". In the side navigation, it takes לוח תכנון's place.
- `/projects`: "בתכנון" section above the existing Projects; a Planned Project page with three figures, the source bar and the source list; the צור פרויקט confirmation screen.
- מיפוי: opening a fund shows the Earmark bar.
- `/planning` and its subpages are deleted, and so is the home page's planning panel, which reads scenarios and the planning pace today.
- UX rules this feature is held to: numbers over sentences, one primary action per screen, no explanatory paragraphs on the page. The sketches agreed in the design session (החודש with the עו"ש first, the brokerage row per Position, plan cards and fund bars, the Planned Project page) are the reference.

### Architectural decision to record

A Deposit writes balances on מיפוי. This changes two rules in CONTEXT.md: "every balance is typed by hand" and "there is no transfer concept". It deserves an ADR that amends ADR 0007: balances are still typed by hand for everything except the movements the household marks in החודש, צור פרויקט and משיכה. Those write the same dated rows a hand update would, with the Contribution set, so history, returns and one-row-per-day need no special case.

## Testing Decisions

- A good test drives a module through its public interface with realistic household figures and checks what comes out — balances, Earmarks, progress, legs. It never reaches into intermediate structures.
- Tested: modules 1–7 above.
- The invariants get their own tests, one per operation:
  - a Deposit and its undo leave the household total on מיפוי unchanged;
  - a Withdrawal lowers the total by exactly what was withdrawn (the money left the household), and returns read it as a Contribution, not a loss;
  - צור פרויקט lowers funds and RSU lines by what was confirmed and adds the Project at its Total Cost; with the default Total Cost and no loan, the total moves only by the rate difference and the RSU tax. A loan leg adds to the Project with no Account going down, which is correct while loans are not tracked as debts.
  - a later withdrawal of a linked plan moves money from the fund to the Project's Total Cost, and the total is unchanged but for the rate;
  - two Deposits into one fund on one day, and an undo after a later typed balance, follow the same-day rules above.
  - a Deposit writes no Entry.
- Earmark tests cover פנוי from growth, חסר after a fall, assigning פנוי, and the refusal to over-assign.
- Savings Plan tests cover completion by target vs by period, ended-short, pace shortfall after a skipped month, and edits that leave past movements unchanged.
- Planned Project tests cover a gap with mixed currencies at a named rate, and an RSU source on each line.
- Create Project tests cover a partial create (one source not ready) and a later withdrawal adding a Funding Leg.
- Prior art: the domain tests beside each module under `src/domain` — `balance-history`, `restatement`, `projects`, `distributions`, and the old `planning/execution` tests, whose "plan becomes legs at real rates" cases carry over in spirit. The architecture test keeps guarding ADR 0004.
- Module 8 and the pages are checked by hand in the browser.

## Out of Scope

- Redesigning the existing Project page (Funding Legs, Expenses, Distributions, Valuations).
- Loans as debts: balances, repayments, interest. A loan is a Funding Source and a Funding Leg only.
- Moving an Earmark from one fund to another (done as a Withdrawal and a Deposit).
- Deposits from any Account other than Yuval's עו"ש.
- A Savings Plan's Accounts in a currency other than the עו"ש's (shekels). No conversion happens in a Deposit.
- A fixed split of a brokerage deposit across Positions.
- Proportional spreading of fund growth across Earmarks.
- Choosing RSU lots by hand, or warnings about shares close to qualifying; an RSU source reads a whole מיפוי line's tax rate, and the lot selector picks the vests at צור פרויקט.
- Anything from the old לוח תכנון: scenarios, comparisons, patterns, "free liquid" money.

## Further Notes

- CONTEXT.md needs updating: add Savings Plan, Deposit, Withdrawal, Planned Project, Funding Source, פנוי/חסר; redefine Earmark; remove Scenario, Funding Plan and scenario Deal Terms; revise "there is no transfer concept" under Flagged ambiguities.
- The source of the household's terms is the design session of 2026-12-12; every decision above was confirmed there, except two stated defaults: a plan starts in the month it is created, and a new Project's Total Cost starts as the sum of its confirmed Funding Legs.
- Order of work suggested: money-market split and Savings Plans with החודש first (they are useful alone), then Earmarks and withdrawals, then Planned Projects, then צור פרויקט and the deletion of the לוח תכנון.
