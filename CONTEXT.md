# Jubot

A private household financial dashboard for two people (Yuval and Eden) who keep separate
bank accounts and credit cards but manage their money as a single unit. It replaces a
Google Sheet that tracked monthly income/expenses, a net-worth snapshot, investment
planning, RSU forecasting, and per-project real-estate holdings.

The UI language is Hebrew. This document records the canonical Hebrew term for each concept
alongside its English identifier, which is what appears in code.

## Language

### People and scope

**Person** (אדם):
One of the two humans in the household. There are exactly two: Yuval and Eden.
_Avoid_: user, account holder, member

**Household** (משק בית / משותף):
The two People treated as one financial unit. Every household-level number is derived from
Person-level data, never entered directly.
_Avoid_: family, couple, joint

### Income and expenses

**Personal Category** (קטגוריה אישית):
A spending or income bucket owned by exactly one Person, using that Person's own naming.
Yuval's `בריאות` and Eden's `רפואה` are two distinct Personal Categories.
_Avoid_: category (ambiguous — always qualify personal vs household)

**Category Type** (סוג קטגוריה):
Either הכנסה or הוצאה, fixed when a Personal Category is created and not varied per month.

**Saving** (חיסכון):
`הכנסות − הוצאות` for a period. It answers one question: how much is available to move into
projects. It is always computed and never entered.
_Avoid_: surplus, balance, net, leftover

**Household Category** (קטגוריה משותפת):
A spending or income bucket at the Household level, defined as the sum of the Personal
Categories assigned to it. It has no amounts of its own.
_Avoid_: shared category, common category, combined category

**Category Assignment** (שיוך קטגוריות):
The rule that routes a Personal Category into a Household Category. Many Personal
Categories may be assigned to one Household Category; a Personal Category is assigned to
at most one Household Category.
_Avoid_: mapping, מיפוי (reserved for **Where Is The Money** — see below)

### Net worth

**Where Is The Money** (מיפוי):
A dashboard of where the household's money sits right now and how much is in each place —
every Account with its current balance, typed in by hand, and every dollar figure shown in
shekels too. It answers "where is our money and how much of it", not "what are we worth".
Updating it means changing a balance; there is no separate act of "taking" anything.
The exceptions to typing are the movements marked on חסכונות — a **Deposit** and a
**Withdrawal** — which write the same dated balances a hand update would (ADR 0008).
Every line is a typed amount except two kinds, which arrive ready-made and are not computed
on מיפוי. RSU is two lines supplied by the RSU page — Qualified Shares and
Unqualified Shares, which differ in the tax a sale would pay — and the RSU page's vests
and sales are its Contributions. A Project's line is its **Total Cost** (עלות
כוללת): one figure covering closing, renovation and everything else that went into the
property — until a Valuation is stated, after which the line reads the latest Valuation
with its source beside it (ADR 0005), and the gap to Total Cost is the property's return.
Opening the Project shows its Total Cost and Funding Legs; what the Legs brought beyond the
Total Cost sits in the Company's bank account and is counted there, never twice.
An Account's Positions are shown only when it is opened, and so is a fund's **Earmark**
bar — the same bar חסכונות shows under "לפי קרן". Side-by-side comparison is not part of
מיפוי, and Value Basis appears only as a Valuation's source.
Dollar figures read in shekels at Bank of Israel's שער יציג, fetched daily — the one figure
on מיפוי nobody types. Every balance change is kept with its date, silently: the household never sees or
manages the history, but it is what answers "are we on course" — net worth over time,
and returns.
It reads four ways: the whole, by currency (₪ / $), by Bucket, and by Asset Class —
the last with or without the פנסיוני Bucket.
_Avoid_: snapshot, צילום (the earlier implementation's word, which the household found
opaque), mapping of categories, balance sheet, net worth

**Value Basis** (בסיס השווי):
How an Account's value was arrived at: שווי שוק (an exact market figure), עלות (what was
put in), or הערכה (someone's judgement). Real estate reads at עלות until something is
stated about it — a re-appraisal is שווי שוק, a sponsor's own report of growth is הערכה
(ADR 0005).
_Avoid_: valuation method, source

**Funding Leg** (רגל מימון):
One source that funded a project, in the currency the money started in. Every purchase so
far has had the same two:
- **converted shekels** — shekels from Israeli accounts, converted to dollars. Its shekel
  cost is fixed forever: CGM 1's 109,800₪ at 3.14 became $35,000.
- **dollars from the start** — Eden's Apple RSU, sold. It never was shekels, so it has no
  shekel cost; in shekels it is worth whatever the dollar is worth today. CGM 1's $69,000.
A project's capital is $104,000. What it took in shekels is 109,800₪ plus $69,000 at
today's rate — at a dollar of 10, 799,800₪. The sheet's 3.29 beside the RSU leg is the
day's rate, not a cost, and nothing reads it.
_Avoid_: source, contribution, tranche

**Currency Exposure** (חשיפה למט"ח):
The share of household value denominated in a foreign currency, determined by what each
Account *is*, never by how it was funded. A $104,000 stake is fully exposed even if two
thirds of the money began as shekels.
_Avoid_: FX exposure (English), dollar exposure

**Annual Review** (סיכום שנתי):
A frozen, cross-feature record of where a year ended — the מאזן bottom line, מיפוי as the
year closed, project positions, RSU position. Unlike מיפוי it spans every feature, and
unlike the ledger it does not change once written.
_Avoid_: yearly snapshot, archive, year close

**Account** (חשבון):
A single place value is held — a bank account, a money-market fund, a pension, a brokerage
holding, an RSU position, or a stake in a real-estate project. Every Account carries a
native currency. All of it is the Household's: no Account is owned by one Person.
_Avoid_: asset, holding, position

**Bucket** (קבוצה):
What an Account is *for*: נזילות (bank accounts — the עו"ש, the Companies' Mercury
accounts included), השקעות (money put to work), or פנסיוני (pension and קרן השתלמות,
locked until retirement or term). Every Account is in exactly one.
_Avoid_: category (taken by Personal Category), type, נדל"ן as a Bucket

**Asset Class** (אפיק):
What an Account's money is actually *in*: מזומן, שוק ההון, or נדל"ן. Independent of
Bucket — a pension is פנסיוני by Bucket and שוק ההון by Asset Class, because its tracks
hold the S&P 500. Splits by Asset Class can be read with or without the פנסיוני Bucket.
_Avoid_: asset type, allocation

**Contribution** (הפקדה):
Money put into an Account from outside it, less money taken out, as opposed to growth
inside it. A pension's or a קרן השתלמות's is a standing monthly amount, typed once and
assumed until changed — it comes out of gross salary and never appears in the מאזן.
Elsewhere a Contribution is noted beside the balance update it explains — by hand, by a
**Deposit**, which notes +X on the fund (or on each Position it bought) and −X on the עו"ש,
or by a **Withdrawal**, which notes −X on each fund money left. It may be negative. Return is the balance change less Contributions.
_Avoid_: inflow, funding (taken by Funding Leg); a Deposit is the act, the Contribution is
what it notes

**Account Holder** (על שם):
The Person a personal account is in the name of and who looks after it — a bank account,
a pension, a קרן השתלמות. It is a label, never a split: nothing on מיפוי is
divided between the two People. Company accounts and Projects have no Account Holder.
_Avoid_: owner, belongs to

**Entry** (רישום):
One amount for one Personal Category in one calendar month. This is the atomic record of
the מאזן. Months are always real calendar months — the year a figure belongs to is never a
matter of which table it was typed into.
_Avoid_: row, cell, record, line item

### Projects and holdings

**Company** (חברה):
A US LLC the household owns, with its own bank account at Mercury. CGM ALPHA holds the
North Dallas homes (CGM 1, CGM 2); CGM BETA buys and sells land. A Company's bank account
is an Account on מיפוי — Bucket נזילות, Asset Class נדל"ן: it is a bank account,
and the money in it is the Companies' real-estate money (ALPHA's reserves and rent,
BETA's land money). It is separate from the Projects a Company holds.
_Avoid_: LLC alone, entity, business

**Project** (פרוייקט):
A closed Pot of capital with a name and a purpose — CGM 1, CGM 2, Meteor 6. Its Funding
Legs fill it, its Expenses drain it, and `יתרה = legs − expenses`. Expenses are always paid
*out of* the Pot, never added to it; putting more money in means adding a Funding Leg.
_Avoid_: investment, deal, asset

**Total Cost** (עלות כוללת):
Everything that went into a Project's property — closing, renovation and the rest — as one
figure typed on the Project. It is what מיפוי shows for a Project until a Valuation is
stated. It is not derived from the Pot's Expenses.
_Avoid_: purchase price (only part of it), cost basis

**Planned Project** (פרויקט בתכנון):
A Project before צור פרויקט: a name, the currency it will be run in, and what it needs —
CGM 3, $150,000. It reads three figures, **needed, covered, missing**, and one bar coloured
by its Funding Sources. Every source not in its currency reads in it at today's שער
יציג, marked "לפי שער היום"; without a rate such a source is counted nowhere, never at a
rate nobody named. It lives in its own table and is shown only on פרויקטים ונכסים under
"בתכנון" and on its own page: nothing on מיפוי, שווי נטו or the Annual Review reads it, so
a plan never inflates what the household owns. Its only trace elsewhere is the Earmark a
fund-withdrawal source puts on a fund's bar, which moves no figure.
_Avoid_: scenario, deal, pipeline, draft project

**צור פרויקט** (Create Project):
A Planned Project becoming a Project, on one confirmation screen with a row per Funding
Source. A ready row is confirmed with its actual amount and, where its currency is not the
Project's, the rate it was converted at. A fund or a finished Savings Plan goes down on מיפוי
with a negative Contribution, its Earmark goes, and it becomes a "converted shekels" leg. An
RSU source sells, lot by lot on the RSU page, the shares the lot selector proposes out of its
line's lots for what the source was planned to bring after tax (the count can be changed),
and becomes a "dollars from the start" leg of what the sale netted. A loan and another source
become legs as they are. The Project's Total Cost starts as the sum of the legs and can be
typed instead; on מיפוי the household total then moves only by the rate and the RSU tax, and
up by a loan. A Savings Plan still saving stays linked to the Project; a fund-withdrawal
source not confirmed returns its Earmark to פנוי; anything else not confirmed stays on the
Planned Project as its record, which nothing reads further.
_Avoid_: execute, convert, launch

**Funding Source** (מקור מימון):
The future-tense Funding Leg: a kind, an amount in its own currency, and what the kind
names — no rate, since nothing has been converted yet. Five kinds:
- **Savings Plan** — creates a real plan, linked to the Planned Project ("10,000 × 5" is
  a plan with a 50,000 target); what it brings is the plan's own target, and the page
  shows what it has saved so far.
- **Fund withdrawal** — a fund and an amount: the Planned Project's Earmark there, no
  more than the fund's פנוי.
- **RSU** — one of the two RSU lines on מיפוי ("עברו שנתיים" by default) and a gross
  amount up to that line's value; it brings the amount less that line's tax rate, once.
- **Loan** (a lender) and **other**.
_Avoid_: leg (a Funding Leg is what a source becomes at צור פרויקט), tranche

**Pot** (קופה):
The capital inside one Project, in the one currency that Project is run in. It has a
balance, it is filled and drained, and it is closed: it cannot go below zero and cannot be
topped up except by a Funding Leg.
_Avoid_: פוט (the English word in Hebrew letters, which is what this was called and reads
as a transliteration rather than as Hebrew), קרן (taken: קרן השתלמות, קרן כספית, and
"principal"), חשבון (taken: that is an Account in מיפוי)

**Valuation** (עדכון שווי):
A dated, sourced statement of what a Project is worth now — a re-appraisal, or the
sponsor's own report. It is an event, not a running number: nothing extrapolates between
two of them, and a Project reads the last one stated. Per ADR 0005 it carries a Value
Basis, which is what separates an appraisal from the sponsor's word.
_Avoid_: growth, appreciation, mark-to-market

**Distribution** (חלוקה):
Money a Project pays back, and the row says what became of it. **Taken**, it lands in an
Account מיפוי already counts, so `יתרה` does not move — that money is no longer this
Project's to deploy. **Rolled** (מגולגלת), it stays in and can be deployed again, so
`יתרה` rises by it. A rolled one is never a Funding Leg: a Leg is capital from outside and
sets the effective rate, and profit the Project made is neither.
_Avoid_: income, return, profit, dividend

**Deal Terms** (תנאי העסקה):
What a project's sponsor stated it would return — target return, hold period, distribution
pattern. Recorded once from the paperwork, entered by hand for now. It is a promise, not a
measurement.
_Avoid_: return, yield, performance (those imply something measured)

**Position** (החזקה):
What an Account is invested in — `1159235 ACWI`, `1209220 FTSE` — and how much of the
Account sits in it, in the Account's currency. Answers "what did we buy, and how much is in
each". An Account with Positions has no balance of its own: its balance is the sum of its
Positions, so updating it means updating them. An Account without Positions is updated
by its balance. Uninvested cash inside such an Account is one more Position, "מזומן".
Asset Class belongs to the Account, never to a Position. Positions move with the market
and nothing is wrong when they do.
_Avoid_: holding, allocation, asset

**Earmark** (ייעוד):
A Savings Plan's or a Planned Project's claim on money inside one fund — קרן חירום's
120,000₪ of the איילון fund.
Answers "what is this money promised to". It is derived, never typed: the sum of the plan's
movements in that fund — its Deposits, Withdrawals, assignments of פנוי, releases and
opening figure. A plan spread over two funds holds one Earmark in each, and what it has
saved is their sum. A fund reads as one bar split into its Earmarks plus **פנוי** or
**חסר**. Unlike a Position, an Earmark can be *underfunded*, and that is a meaningful
state. An Account updated through Positions is not split into Earmarks: it moves with the
market. A Planned Project's Earmark is its fund-withdrawal Funding Source — typed, not
derived — and reads on the bar as "CGM 3 · בתכנון"; it is claimed out of פנוי like an
assignment, and goes back to פנוי when the source or the Planned Project is removed.
_Avoid_: goal, target, reserve, allocation

**פנוי / חסר**:
A fund's balance less its Earmarks. When positive it is **פנוי** — money no plan claims;
interest and growth land here and are never spread across the Earmarks, so a plan's saved
amount moves only with its own movements. One tap assigns (שיוך) פנוי to a plan. When negative it
is **חסר** — the balance fell below what is earmarked, shown as such rather than hidden by
a proportional split. Neither is stored.
_Avoid_: surplus, free cash, unallocated, deficit

### Savings

**Savings Plan** (תוכנית חיסכון):
A monthly intention with a home: a name, an optional monthly amount, an optional target,
an optional number of months, and the Accounts its money goes into — one or more funds, or
one brokerage Account — a car fund, the emergency fund, the monthly brokerage deposit. It
starts in the month it is created; one without a target may name a month already past, and
any plan may start from opening figures — money saved before Jubot, each in the fund it
sits in — which count toward it without moving a balance; every fund named that way
becomes one of the plan's, beside the one its Deposits go into. A plan without a monthly
amount asks for nothing: the emergency fund already whole is a plan of 120,000 already in
איילון and no more. With a target it reads "90,000 / 120,000 · חודש 4
מתוך 6"; without one, "הופקדו 140,000 מאז 1.25". What it has saved is the sum of its
Earmarks — its own movements, never a fund's growth. A plan with a period shows how far
behind its monthly pace it is. It reads **הושלם** at its target or once its last month has
passed, whichever is first, and leaves החודש; a plan whose period ended short of its target
reads **הסתיים · 100,000 מתוך 120,000**, to be extended or withdrawn. A **Withdrawal**
moves it to the archive. It is editable at any time without touching past movements.
Deleting a plan drops it and its movements; the balances its Deposits and Withdrawals wrote
stay, so its money stays where it is, no longer any plan's. In shekels only. A plan created
by a Planned Project's Funding Source is linked to it and tagged **פרויקט**: it is in
החודש like any other, but has no Withdrawal of its own — its money is spent through the
Project. Deleting the Planned Project makes it an ordinary plan that keeps its money.
At **צור פרויקט** a plan that finished saving is withdrawn into the new Project; one still
saving stays linked, now to the Project, and its later Withdrawal becomes one more Funding
Leg of it.
_Avoid_: goal, allocation, scenario; **Saving** (חיסכון) is `הכנסות − הוצאות` and appears
beside it only as "נחסך לפי המאזן"

**Deposit** (הפקדה):
The act of moving money from Yuval's עו"ש into one of a Savings Plan's Accounts — by
default the one its last Deposit went into — marked once in החודש. It raises the fund (or, for a brokerage Account, each Position bought), lowers the
עו"ש by the same amount, and notes paired Contributions (+X and −X), so the household total
on מיפוי does not move. It is refused until the עו"ש has a balance dated this month, it
writes no Entry, and it can be undone only in the month it was made, and not once its
plan was withdrawn. The עו"ש is configured once, not chosen per plan.
_Avoid_: transfer, contribution (that is what a Deposit notes)

**Withdrawal** (משיכה):
Spending a Savings Plan's money, and ending the plan. Each fund is prefilled with the
plan's Earmark there and can be lowered. The funds go down on מיפוי with a negative
Contribution, so the household total falls by exactly what left and the returns do not
read it as a loss. Whatever an Earmark has left is released to פנוי — a car that cost
110,000 out of 120,000 leaves 10,000 visibly free — and the plan moves to the archive. No
more than the plan's Earmark leaves a fund (פנוי is assigned first), and no fund goes below
nought. A brokerage Account is released, never paid out of: selling is typed on מיפוי.
A plan saving for a Planned Project is never withdrawn on its own. A plan linked to a
Project pays into it: its Withdrawal becomes one more "converted shekels" Funding Leg at the
rate confirmed, and raises the Project's Total Cost by the same amount, so the money leaving
the fund arrives on the Project's line and the household total moves only by the rate. If a
Valuation is already stated, מיפוי keeps reading it and the Project asks for a new one.
_Avoid_: spend, payout, redemption

### Equity

**Qualified Shares** (מניות אחרי התקופה, the sheet's `RSU After`):
Vested shares that have also passed סעיף 102's 24-month holding period, so a sale is taxed
at the capital-gains rate (25%).
_Avoid_: after, mature, seasoned

**Unqualified Shares** (מניות לפני התקופה, the sheet's `RSU Before`):
Vested shares still inside the 24-month window, so a sale is taxed as ordinary income
(62.17%). A share becomes Qualified by nothing but the passage of time — which makes
*when* to sell a real decision, not an afterthought.
_Avoid_: before, immature, unvested (unvested is a different thing entirely)

## Relationships

- A **Household** contains exactly two **People**
- A **Personal Category** belongs to exactly one **Person** and has one **Category Type**
- A **Household Category** is the sum of one or more **Personal Categories**, via **Category Assignment**
- Creating a **Personal Category** always creates or joins a **Household Category** — none is ever unassigned
- An **Entry** belongs to exactly one **Personal Category** and one calendar month
- מיפוי shows the current balance of every **Account**
- A personal **Account** has one **Account Holder**; a **Company**'s account and a **Project** have none
- An **Annual Review** freezes one year's unrecomputable facts; its מאזן figures stay live
- A **Savings Plan** deposits into one or more funds, or one brokerage **Account**; each **Deposit** comes out of the one עו"ש
- A **Savings Plan** holds one **Earmark** per fund it has money in; a fund's balance is its **Earmarks** plus **פנוי**, or less **חסר**
- A **Planned Project** has **Funding Sources**; a fund-withdrawal source is its **Earmark** on that fund, and a Savings Plan source is a **Savings Plan** linked to it

## Example dialogue

> **Dev:** "Yuval's `בריאות` and Eden's `רפואה` — is that one **Personal Category** with two names?"
> **Domain expert:** "No, two separate **Personal Categories**. Each of us names our own. But at the household level I want one line for health, so both get a **Category Assignment** into the same **Household Category**."
> **Dev:** "So if Eden renames hers, does the **Household Category** change?"
> **Domain expert:** "No. The **Household Category** has its own name. The assignment is what connects them."

## Flagged ambiguities

- **מיפוי** was used for both the net-worth snapshot and category-to-category routing.
  Resolved: מיפוי means **Where Is The Money** only; category routing is **שיוך קטגוריות**.
- **מיפוי** was first built as a history of dated "צילומים" that had to be taken and then
  filled in. Resolved (2026-12-04): the household could not use it. מיפוי is a dashboard
  of current balances, entered by hand — not pulled from RiseUp. Its history starts on the
  day the first balances are typed; older history from the household's sheet is a later,
  separate import.
- The per-Person columns in the sheet mix "whose expense" with "whose account paid".
  Resolved: a **Personal Category** records spending attributed to that **Person**;
  which Account the money physically left from is a separate concern.
- **EPP** is Apple's employee food benefit, not ESPP (the stock purchase plan). Eden's
  `העברות EPP` and Yuval's `אוכל APPLE` are the same real-world spend under two names —
  the canonical example of two **Personal Categories** sharing one **Household Category**.
- There is no transfer concept in the מאזן. Money moved into savings or projects is not
  recorded there at all; it appears as balances moving on מיפוי. Revised (2026-12-12): a
  **Deposit** marked in החודש is a movement the system records, and it records it only as
  balances moving on מיפוי, with paired Contributions — never as an Entry (ADR 0008).
  A **Withdrawal** (2026-12-13) is the second, recorded the same way with a negative
  Contribution on each fund.
- A Project's Pot and Expenses and its Total Cost could disagree. Resolved for now
  (2026-12-04): מיפוי uses Total Cost alone and ignores the Pot; whether the Pot stays at
  all is set aside.
- CGM 2 was once $82,000 converted but not yet invested. Resolved (2026-12-04): both
  North Dallas homes have been bought; CGM 2 is a Project like CGM 1.
- Whether the 24 months behind Qualified/Unqualified run from grant (as the RSU code has
  it) or from vest (as the household said) is open, and belongs to the RSU page.
  מיפוי only labels its two RSU lines "עברו שנתיים" / "טרם עברו שנתיים".
- The exact share counts behind Qualified/Unqualified need checking against the live
  formula (`RSU_Grants!M50`) — the markdown export loses cell references, and the two
  blocks appear to be priced differently.
