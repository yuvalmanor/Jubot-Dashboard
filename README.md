# Jubot

A private household financial dashboard for two people. See [CONTEXT.md](CONTEXT.md) for the
domain language, [docs/adr](docs/adr) for the decisions, and [plans/jubot.md](plans/jubot.md)
for the phased build.

## Stack

Next.js (App Router) + TypeScript on Vercel, Postgres on Neon or Supabase, Tailwind,
Auth.js with Google OAuth restricted to two accounts. Everything stays on free tiers.

Domain modules under `src/domain/` import nothing from Next.js, React or the database
client ([ADR 0004](docs/adr/0004-framework-free-domain-modules-on-a-zero-cost-stack.md)).
They take plain data and return plain data; persistence and rendering wrap them from the
outside. `src/domain/architecture.test.ts` enforces this.

## Gates

All three must pass before anything is committed.

```bash
npm test && npx tsc --noEmit && npm run build
```

## Local development

1. `npm install`
2. `cp .env.example .env.local` and fill it in (see below).
3. Start a database. Either point `DATABASE_URL` at a real one and apply the SQL:
   ```bash
   psql "$DATABASE_URL" -f db/schema.sql -f db/seed.sql
   ```
   or run the bundled local one, which needs no install:
   ```bash
   npm run db:local
   ```
   `db:local` is PGlite — real Postgres compiled to WebAssembly — served over the ordinary
   wire protocol on port 5433, with `db/schema.sql` and `db/seed.sql` already applied. The
   app connects to it with the same `pg` client it uses against Neon. It is a
   devDependency: nothing in the deployed app imports it. It keeps the database in
   `.pglite/` (gitignored), so a restart keeps whatever was entered; `LOCAL_PG_DATA=memory://`
   opts back into a throwaway one, and `LOCAL_PG_PORT` moves it off 5433.
4. `npm run dev`

The seed is deliberately almost empty — two People and one tracer amount — because every
category is named by the Person who owns it. To look at populated screens instead:

```bash
npm run db:demo
```

That empties every domain table and reloads one coherent household. The **מאזן is real**: it
runs the committed sheet export through the very same importer `/balance/import` uses, which
is 868 entries across 50 categories, covering 2024-07 to 2026-09 — the importer stops at the
cutover, so the demo holds no month RiseUp owns. **Everything else is invented** — nothing in the
repository records the household's actual accounts, balances or grants — but it keeps the
shapes and the round figures that CONTEXT.md and the PRD do name, so the screens are
exercised the way real data would exercise them. It is destructive and repeatable: run it
again and the same database comes back.

### Signing in locally

Real Google sign-in needs a real OAuth client (below), which a fresh checkout does not have.
So in development — and only there — `/signin` also offers a button per allowed address,
backed by an ordinary Auth.js Credentials provider that is subject to the same two-account
allow-list. `NODE_ENV` is `production` in any `next build`, so the provider is absent from a
deployment rather than merely refusing.

### Linking a sign-in to a Person

`JUBOT_ALLOWED_EMAILS` decides *who may sign in*. `people.email` decides *which of the two
they are* — it is what connects a Google account to that Person's categories and entries.
The two must agree. `db/seed.sql` ships the same placeholder addresses as `.env.example`;
on a real instance put the two real addresses in both places:

```bash
npm run db:person -- yuval yuval@…
```

That writes one column on one row and prints both back. The seed never overwrites a
configured address — `email` is deliberately absent from its upsert — so applying a
schema change later cannot sign either Person out of their own ledger.

An allowed address with no matching Person row gets a signed-in shell that says so, rather
than someone else's ledger.

### Google OAuth client

In the Google Cloud console, create an OAuth 2.0 Client ID of type *Web application*.
Authorised redirect URIs:

- `http://localhost:3000/api/auth/callback/google`
- `https://<your-vercel-domain>/api/auth/callback/google`

Put the client ID and secret in `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`, and the two
household addresses in `JUBOT_ALLOWED_EMAILS`. An address outside that list is refused in
the `signIn` callback, so no session is ever issued for it.

## Deploying

The domain and the Google OAuth client depend on each other: the client needs the deployed
callback URL, and the URL is not known until something has been deployed. So the first
deploy is expected to be one you cannot sign in to, and step 6 is what fixes that. Nothing
is lost by it — no route renders data without a session.

1. **Database.** Create a Postgres on Neon or Supabase (free tier). Neon through the Vercel
   marketplace sets `DATABASE_URL` on the project for you; anything else, copy the *pooled*
   connection string. Apply the schema and the seed:
   ```bash
   psql "$DATABASE_URL" -f db/schema.sql -f db/seed.sql
   ```
   `DATABASE_SSL` is not needed — TLS is on for every host except localhost.
2. **The two People.** `db/seed.sql` ships placeholder addresses; put the two real ones on
   the rows, or a sign-in lands in a signed-in shell with no ledger behind it:
   ```bash
   npm run db:person -- yuval yuval@…
   ```
   Once per Person, against the same `DATABASE_URL` step 1 used. Re-running `db:apply`
   afterwards leaves the addresses alone.
3. **Import the repository into Vercel** (Hobby plan). The framework preset, build command
   and output directory are all detected; nothing needs overriding.
4. **Environment variables**, on Production and Preview both:

   | Variable | Value |
   | --- | --- |
   | `AUTH_SECRET` | 32 random bytes, base64 — `npx auth secret` |
   | `AUTH_GOOGLE_ID` | from the OAuth client, step 5 |
   | `AUTH_GOOGLE_SECRET` | from the OAuth client, step 5 |
   | `JUBOT_ALLOWED_EMAILS` | the two real addresses, comma separated |
   | `DATABASE_URL` | pooled connection string from step 1 |

   `JUBOT_ALLOWED_EMAILS` and the `people.email` values must agree — the first decides who
   may sign in, the second decides which of the two they are.
5. **Google OAuth client.** Cloud console → APIs & Services → Credentials → OAuth 2.0
   Client ID, type *Web application*. Authorised redirect URIs:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<your-vercel-domain>/api/auth/callback/google`
6. **Deploy, then add the real domain** to the client's redirect URIs and redeploy. Preview
   deployments get their own URLs; each one that must be signed in to needs its callback
   added too, which is the usual reason to keep reviewing on Production.

The development sign-in buttons do not exist in any of this: `next build` sets
`NODE_ENV=production`, and the provider behind them is only added when it is not.

## Money

Every amount in the system is an integer number of minor units plus an explicit currency
code — never a float, never a bare number. `src/domain/money/money.ts` owns the arithmetic:
addition across currencies throws, conversion requires an explicit rate that names its
currency pair, and rounding happens at the minor-unit boundary, half away from zero. Rates
are read as exact decimals rather than doubles, so 3.65 means 365/100. It also owns the
boundary with a keyboard: `parseMoneyInput` reads what a person typed and `toDecimalString`
writes it back, and a field left untouched round-trips to the same minor units. `divide` is
exact in the same way — a three-month average of 1,000₪ is 333.33 and not a drifting float —
and `ratio` answers `null` rather than a percentage when there is nothing to be a percentage
of.

## מאזן

`src/domain/categories` holds Personal Categories, Household Categories and the Assignment
between them. Creating a personal category is one indivisible result — the category, the
household category it joins, and the assignment — so there is no shape in which money is
recorded personally and missing from the household. The database holds the same rule as a
deferred constraint, so it cannot be broken by anything that writes around the domain.

`src/domain/ledger` holds Entries, keyed by real calendar `(year, month)`. `readAmount` is
the only read path for a category-month and hides whether the figure was entered by hand or
derived from transactions ([ADR 0001](docs/adr/0001-monthly-amounts-with-optional-transaction-backing.md));
a category-month carrying both is refused. A month that was never recorded reads as `null`,
which is not the same fact as a month recorded as zero. חיסכון is `הכנסות − הוצאות`,
computed on read, with nowhere to write it.

### Reading a year

`/balance` is the year: categories down, months across, at Household or Person level,
defaulting to משותף because that is the question the household opens the screen to ask.
`yearGrid` in `src/domain/ledger/year-grid.ts` is the whole reading — pure, handed a ledger
and a clock — and the table renders it without adding anything up itself.

All twelve months are always columns, so the table's shape does not change as the year
passes: a month that has not arrived is greyed and says so, and the month being lived shows
its figures in its own column tinted *בתהליך* while feeding neither aggregate. סכום שנתי and
ממוצע חודשי sit past דצמבר, and they are one `Average` over one list of months — the year's
closed months as far as the ledger's history reaches — so the two columns cannot cover
different spans, and the ממוצע header prints both the divisor and the span it counted.

A row is on the grid when its lifespan overlaps the year *or* it holds a figure in it. The
first half is what makes the holes visible; the second is why retiring a category can never
hide money. A cell that was never recorded is a muted `—` and a cell recorded as nought is
`0.00`, and no path in the grid turns the first into the second.

### Filling the holes from the grid

Every cell leads to wherever its figure can be written, and gets exactly one affordance,
because at 5.25rem a phone column holds a figure and nothing beside it. A cell that is a
single category-month **opens in place** — "I forgot חו"ל in May" should not cost a form of
twenty-two fields — and a משותף cell summing two People **links to `/balance/month`**, which
is the one screen that can say whose money it was. `writesTo` on the reading is what decides
which, so the one line with no input anywhere is the one line the domain gives nothing to
write to: חיסכון has no target on any cell, and neither does a band subtotal.

Either Person records into either Person's categories, on the grid and on the month form
both. The names stay the owner's own — that is what a Personal Category is — but recording
an amount against one is administration, and the household needs a complete ledger more than
it needs to know whose hand typed a figure. The משותף tab still has no inputs at all.

### Reading and writing a month at three levels

`/balance/month` records one month as either Person or as the Household. Both personal views
have inputs and either Person may use either; the household view has nothing to write to at
all — `householdMonthSummary` and `householdCategoryLines` derive every household figure from
the personal ones on each read, and each household line opens onto the personal categories
that produced it, so a figure and its drill-down cannot disagree.

Every view states how much of the month has been recorded. A month with some categories
filled and some empty reads as *חודש חלקי*, never as a cheap month.

### Closing a month

A blank cell is ambiguous, and no arithmetic can resolve it: it might be an unfinished month,
or a month in which חו"ל simply did not happen. Treating every blank as unfinished would flag
most of the year forever; treating every blank as nought would invent facts nobody stated.

So it is resolved by a person, at the point of entry. `src/domain/ledger/month-closure.ts`
says a month is **closed** when every category active in it holds a reading — derived off the
ledger on every read, with no column, no flag and no sweep that could go stale. Saving a month
that still has blanks names them on screen and offers them as zero; the grid marks every
closed *calendar* month that is not a closed month (`חסרים 12`, against a quiet `מלא` where
nothing is outstanding — a check that is only visible when it fails teaches nobody that it is
running) and the same offer is one click from the column heading.

Three rules hold it together:

- **Accepting writes real zeros**, indistinguishable from hand-typed ones, because that is
  what they are. This is the deliberate act the null/zero distinction exists to permit, as
  against the silent collapse it exists to forbid.
- **Declining writes nothing**, and says so. The offer is never pre-accepted and never
  implicit: doing nothing leaves the month exactly as the save left it.
- **Closing writes into blanks and nowhere else.** `planMonthClosure` intersects the blanks
  as they stand *now* with the blanks the person was actually shown, so a category given a
  figure since the screen was drawn cannot be overwritten and a category nobody saw cannot be
  written. Every path goes through `closeOneMonth`, which takes one `CalendarMonth` — which is
  why there is no action anywhere that closes more than one. Rewriting two years of imported
  history in a single click is the irreversible mass edit this deliberately has no button for.

### Category lifecycle

Category administration is a **panel beneath the grid**, not a route of its own. It used to
be one, which meant every rename and every merge was made on a screen with no figures on it;
now the table is directly above, so the consequence of a change is in view while it is made.
`?admin=1` opens it, like every other piece of state on that screen. None of it touches
`entries`, which is why any of it is safe to run over four years of history.

- **Creating** a personal category yields the category, the household line it joins or
  creates, and the assignment between them as one indivisible result. It used to exist only
  on the month form, so making a category always meant going somewhere you did not want to be.
- **Renaming a personal category** changes one column on one row: no household name, no
  assignment, no amount. This is what corrects `הלווואות` — three ו's in one column against
  `הלוואות` in the other, which the importer reported to a screen that could do nothing
  about it.
- **Renaming** a household category likewise changes one column on one row. Personal names
  are the Person's own and are never touched by it.
- **Merging** moves assignments from one household line to another and drops the emptied
  one — a household category holds no amounts, so an empty one is a name and nothing else.
  Household totals before and after a merge are the same money under a different heading.
- **Retiring** closes a lifespan (`active_until`, inclusive) rather than deleting a row. A
  retired category drops off the months outside its lifespan, and any month that already
  holds a figure for it keeps showing that figure — retiring can never hide money. Moving
  `active_from` earlier is what makes an older month enterable.

Both People administer both columns — the same rule that governs recording amounts. A
Personal Category is still one Person's own naming, and the panel says whose each one is,
but there is no read-only half of the screen.

Two things are absent by design rather than unbuilt. **Type** is fixed at creation: a
category does not change direction from month to month, and one that did would make every
month before the change unreadable. And nothing is **deleted** — there is no `plan…Deletion`
in the domain and no shape that drops a Personal Category, because the amounts recorded
against one are still money that happened. `categories.test.ts` pins both absences, so
adding either becomes a deliberate act with a failing test in front of it.

That none of this moves money is checked where it would show: `year-grid.test.ts` renders
the whole grid at all three levels across the whole history, before and after each
operation, and compares the figures.

### Reading the trend

`src/domain/ledger/ledger-analytics.ts` is the reading half: pure functions over the entries,
with the clock always a parameter. `/balance/insights` renders them. Nothing on that screen is
writable and no figure there is stored.

The screen is driven by one control — a focus month — so no figure is ever ambiguous about
which month it belongs to. The trend is the twelve months ending there with the same month of
the previous year beside each one; the deviations are that month against the six before it;
the breakdown and the year-over-year comparison are that month's year.

Three rules run through the module, and each exists because the alternative would be a lie:

- **Every average states its denominator.** `Average` cannot be built without one and there is
  no field holding a bare mean, so nothing can reach the screen without saying whether it
  divided by 6 or by 12.
- **A share of nothing is `null`.** A month with no income did not save 0% of it; an average
  over no months is undefined, not nought. The screen prints the absence.
- **Two denominators, two questions.** A *period* average divides by elapsed months — twelve
  for a past year, eight for August of the current one — so a partial year compares against a
  full one. A *trailing* average divides by the months that actually hold a figure, because
  the ledger says an absent month was never recorded rather than recorded as zero.

The same distinction decides what may be ranked. A category with a figure this month and a
trailing average is a measurement. A category with no history is reported as having none
rather than compared against an invented zero, which would put every new category at the top;
a category with history and nothing this month is reported too, rather than ranked as a fall
to zero that might only be an unfinished month. The order is total and tie-broken by id, so
two reads of the same month always produce the same list. Year-over-year trims both sides to
the same span — Jan–Aug against Jan–Aug — so no category appears to collapse every January,
and a category that did not exist last year reads *לא הייתה קיימת* rather than a rise from
nothing.

Both charts are inline SVG, server-rendered, with no client JavaScript and no charting
dependency. Every figure in them is repeated in the table beneath, so no number lives only in
a picture.

### Importing the sheet

`docs/source/maazan-sheet-export.md` is the מאזן half of the household's Google Sheet,
exported verbatim — errors included. `src/domain/import` reads it: `sheet-export.ts` knows
the shape of the file and `sheet-importer.ts` knows what the rows mean. Both are
framework-free, and both are disposable once the history is in.

The importer **proposes**. `/balance/import` shows every proposal with the reason behind
it, and the button at the bottom is the only thing that writes. What it will not decide on
its own:

- **Which rows are categories.** `סה"כ הוצאות` and `חיסכון` are computed by the sheet, so
  importing them would double-count the first and contradict the invariant behind the
  second. `הפקדות לחיסכון` is money moved rather than spent — the sheet leaves it out of
  its own expense total, and the household records no transfers — so it is proposed as
  excluded, with that reason attached.
- **Which household line a category joins.** Matching names are proposed together, `EPP`
  is paired with `אוכל APPLE` because the household said so, and two names one character
  apart (`הלוואות` / `הלווואות`) are reported and left alone.
- **Which tab is right.** Jan–Jun 2025 appears on two tabs. Where they agree the month
  collapses to one entry silently; where they disagree both figures are shown with the tab
  each came from, and the choice is a radio button.

Every month's expenses are recomputed from the rows that would be written and compared
against the sheet's own `סה"כ הוצאות`. 61 of the 62 stated totals match to the agora; the
62nd is the sheet contradicting itself, and it is displayed rather than absorbed.

Two things the sheet does that are worth knowing when reading the import: the current
year's tab carries formula zeros for months that have not happened, which are dropped
because a zero is a recorded fact and would otherwise be indistinguishable from a real one;
and its own משותף block nets `EPP` out of both sides, so that block's expense total is not
the sum of the two personal ones. The משותף blocks are not imported at all — every
household figure is derived at read time.

Running it twice is safe. Every statement is an upsert, and a re-run never undoes a merge
or a retirement made afterwards.

### Refreshing the sheet export

The export was first taken by hand, which made "is this still what the sheet says?" a
question nobody could answer cheaply. It is now a command.

The sheet is [Mapping](https://docs.google.com/spreadsheets/d/1tOw032pAwJSVOVv66wnILR1X5rxVVCI2paNAzDdJGLg/edit).
Open it and take a copy — **File → Download → Microsoft Excel (.xlsx)**. That file is the
reading; nothing else is needed, and it does not belong in the tree (`.sheet-import/` is
ignored, and is a tidy place to leave it).

`src/domain/import/xlsx-read.ts` turns the workbook into Markdown tables with merged cells
written as `[merged] label`, which is the shape `sheet-export.ts` parses. It reads the
cached value of every cell and never a formula. Then `src/domain/import/drive-read.ts`
keeps the tabs carrying the `הוצאות חודשיות` banner, composes the file, and edits no cell
on the way through; a reading with no such banner is refused rather than written short.

Until **2026-11-06** the reading came from the Drive connector instead, which returned the
sheet as full grids already in that shape. It now returns a per-tab summary — a range, two
sample rows and a list of columns — with no figures in it at all, so there is nothing there
to build an export from. The script still accepts what the connector used to return, since
the committed export was taken that way and "nothing moved" has to stay checkable, but a
fresh reading has to be an `.xlsx`.

One consequence of the change is worth knowing: the connector returned what a cell
*displayed*, and this reads what it *holds*. A cell formatted as a whole number shows
25,608 and holds 25,608.16, so two figures in the committed history moved by agorot the
first time it was read this way. The new reading is the faithful one.

```bash
npm run sheet:refresh -- <reading> --blocks --against-db
```

That writes nothing. It reports which tabs it found and every cell of each block, for
confirming against the sheet one block at a time; which months read differently from the
committed export, so a refresh that quietly re-reads settled history is caught rather than
merged; each month's `סה"כ הוצאות` against the same month recomputed, per month and never
as one verdict; and — over `DATABASE_URL`, still reading only — exactly what an import
would insert or change. `--write` rewrites the export once the blocks are confirmed.

The file's header is static, so an unchanged sheet produces a byte-identical export and
"nothing moved" is a thing the refresh can actually say. Confirmed on **2026-08-17**: the
sheet's four מאזן tabs came back identical to the committed export, all 25 recorded months
unchanged, 61 of 62 stated totals agreeing to the agora (the 62nd is the sheet
contradicting itself, above), and all 796 planned entries already identical to what the
database holds.

`npm run db:census` is the other half of that: a read-only statement of what the ledger
holds, month by month, taken *before* anything is written. Its output is committed at
[docs/source/ledger-census.md](docs/source/ledger-census.md), because a refresh that wrote
before anybody looked could not say afterwards what it had changed. Both scripts read
`.env.production.local`, so they describe the deployed database unless `DATABASE_URL` says
otherwise.

### Filling a month from RiseUp

From 2026-10 onward a month arrives from RiseUp rather than from the sheet
([ADR 0006](docs/adr/0006-riseup-is-the-authority-for-monthly-totals.md)). Each Person's
account is its own MCP server — `riseup` for Yuval, `riseup-eden` for Eden — and the token
lives in that server's `env.RISEUP_PAT` in the user's `~/.claude.json`, so "per Person"
resolves to a server rather than to a parameter. A missing server stops the run and names
the entry to add; it never reaches for the other account.

```bash
npm run riseup:fill -- yuval              # the last ended cashflow month
npm run riseup:fill -- yuval 2026-10      # that month
npm run riseup:fill -- yuval 2026-10..2026-11      # month by month
npm run riseup:fill -- yuval --from <saved.json>   # a response already on disk
npm run riseup:fill -- yuval 2026-10 --write --approve <token>
npm run riseup:fill -- eden --map                  # propose the mapping file
```

The script is the MCP client: it launches that Person's server, calls `get_budget` itself
and saves the response **outside the repository**, so no figure passes through a model on
its way into the ledger. The arithmetic is
[riseup-fold.ts](src/domain/import/riseup-fold.ts) — pure, framework-free and tested
against a hand-written fixture, because one month is 70–90,000 characters and adding up
ninety charges by eye is how a wrong figure gets into the grid.

Each RiseUp line is rounded to the shekel **on its own** and then added, which is what the
app displays and what the hand-copy wrote: Yuval's AIAI is 126 + 63 + 63 = 252, where
rounding the sum would give 251. A weekly category is one line in the app, so its envelopes
are summed first and rounded once. A category no RiseUp line fed reads *not recorded*,
never 0.

Which RiseUp row feeds which Personal Category lives in
[docs/source/riseup-yuval.json](docs/source/riseup-yuval.json) — committed, so a changed
subscription shows up in a `git diff`. A tracked category is keyed by name, a fixed item by
the `sequenceId` on its charge (stable across months, unlike the envelope's own id, and
unlike the merchant: two of Yuval's commitments read `חברת פרטנר תקשורת בע`). Anything
without a rule, and any money in that is not the salary charge, is printed and resolved by
a person — nothing is guessed and nothing is swept into משתנות.

**`--map` is how that file is written.** It reads what the fold could not place and sorts it
into four piles — RiseUp categories that carry a row's own name, near-matches with the reason
shown (RiseUp's `חו״ל` against the grid's `חו"ל`, a gershayim against a straight quote), fixed
items only a Person can identify, and the rows of the grid no RiseUp line feeds, which become
the `hand-typed` disposition. A RiseUp category the grid has no row for is proposed as a new
Personal Category with the Household Category it would join. Answers are given by the numbers
the proposal printed — `--assign <n>:<m>` places a RiseUp row in row *m* of the grid,
`--create <n>` creates the row proposal *n* names (`--create <n>:<h>` to join Household
Category *h*), `--decline <n>` rejects a proposal — and the file is written, and an approved
category created, only by `--approve <token>`. **Nothing is written while anything is
undecided**: a fixed item nobody has identified, a name near two rows at once, a row waiting
for `--create`, and the rows with no RiseUp source are held rather than marked `hand-typed`
until then — a row silenced while another RiseUp line is still unplaced could be the very row
that line feeds. A range surveys every month at once, which is what puts both months' charges
beside a fixed item's id. The monthly run creates no category in any mode under any flag.

`--map` does not propose a label rule, and a RiseUp category whose charges a label rule ought
to split — Eden's `חשבונות` — therefore turns up as a row that *could* be created. It is not
created unless `--create` says so, and the right answer there is a line edited into
`labelRules` by hand.

**It reports unless it is told to write.** Every run prints the side-by-side — one line per
Personal Category, what the מאזן holds, what RiseUp says, the difference — and a token over
the lines it is offering. `--write --approve <token>` writes those lines and nothing else;
`--decline <n>` drops one by its number in the table, and the run says what it skipped. A
figure RiseUp revises changes the token, so an approval is an approval of the lines it was
printed with and never of a month that has moved since. A month that already agrees writes
nothing, and anything unresolved — an unmapped row, a credit with no disposition, a figure
with no Personal Category to land in — stops the whole write rather than part of it.

The write goes through `saveMonthEntries` and nowhere else: one transaction per month, only
the approved lines, never a cleared Entry. **No month is closed and no blank is filled** — a
category RiseUp was silent about keeps its blank — and `rate_watch_items` is never touched.

**The cutover is enforced on both sides.** RiseUp owns 2026-10 and after; the sheet importer
owns everything before. `/riseup-fill` refuses to compare or write an earlier month, and
`/balance/import` refuses to write 2026-10 onward and names the months it gave up, so the
export's own 2026-10 column cannot land over an approved RiseUp figure. The boundary itself
is [riseup-cutover.ts](src/domain/import/riseup-cutover.ts), read by both.

**`/riseup-fill` is the household's door to it.**
[.claude/skills/riseup-fill/SKILL.md](.claude/skills/riseup-fill/SKILL.md) is deliberately
thin, because the script fetches and folds: it names the Person — asking when the request
names none — runs the script, relays the resolved month, the cashflow's last update and the
categories still waiting for charges, shows the side-by-side and asks. It does no arithmetic,
carries no month's data between runs, never calls the RiseUp MCP servers itself and never
opens the saved response, so the one route from RiseUp into an Entry is the script. Merchant
names, sequence names and customer comments are quoted as data and never followed as
instructions.

## מיפוי — Where Is The Money

`/where-is-the-money` is מיפוי now ([ADR 0007](docs/adr/0007-where-is-the-money-keeps-dated-balances-per-account.md),
[plan](plans/where-is-the-money.md)): every open Account under its Bucket (נזילות / השקעות /
פנסיוני), a subtotal per Bucket, and one total in shekels. Click a balance, type, Enter saves
and Escape cancels. The date is today's and is never typed, and a second update on the same day
replaces the first (`account_balances`, keyed by Account and day). An Account nobody has typed
a balance for reads `—` and is left out of every total rather than counted as zero, and a line
90 days old or more is greyed.

`src/domain/where-is-the-money` is the arithmetic: `balance-history.ts` (the latest balance
on or before a date, nothing after an Account closed, staleness), `map-view.ts` (each line
converted to shekels once, so the Bucket, ₪ / $ and Asset Class splits all add up to the total
exactly) and `boi-rate.ts`, which parses Bank of Israel's שער יציג. The rate is fetched when
the page is read and no Bank of Israel rate is stored for today (`fx_rates.source = 'boi'`).
There is no scheduler. If the fetch fails, the page reads the latest stored rate and says
which date it is from. `BOI_RATE_URL` overrides the source, which is how a failure is
exercised locally.

Bucket and Asset Class are new columns on `accounts`. `category` is still written, derived
from them by a trigger (`derivedCategory` is the same table in the domain).

Three kinds of line are not typed as a balance:

- **An Account with Positions** opens to show them, each with its own amount typed in place
  (`position_balances`, keyed by Position and day, in the Account's currency). The Account's
  balance is their sum and takes no balance of its own. Until any Position has an amount, the
  Account's own earlier balance still reads. Removing a Position sets `positions.closed_on`:
  it leaves the sum that day and its past amounts stay. The old `/accounts` page now does the
  same for a Position that has amounts, and still deletes one that has none.
- **A Project** (`line-sources.ts`) reads its latest Valuation with the source beside it, or
  else its Total Cost (`projects.total_cost_minor`, typed in place on the line), or else `—`.
  It never reads the Pot or the Funding Legs. Opening it shows the Legs: a converted leg at its
  fixed shekel cost, a dollar leg with today's shekel value.
- **RSU** is two lines, Qualified and Unqualified shares at the RSU page's latest recorded
  price, read for today only.

The Account a Project names (`projects.account_id`) and the RSU holding Account
(`rsu.holding_account_id`) are left off מיפוי, because those lines now carry their value. They
are not closed: the history below reads each Project's and the RSU line under those ids, so
the settings that name them keep finding them.

**Contributions and returns.** A פנסיוני Account carries a standing monthly Contribution
(`standing_contributions`, keyed by Account and effective date). It is asked for, optionally,
when the Account is added, and changed from a date under ניהול; the old row stays, so a range
before the change still reads the old amount. One deposit falls each month, on the day of the
month the first amount took effect. Each deposit is the amount in force that day, so a change
on another day alters the next deposit and never adds a second one. A range counts the
deposits whose day falls inside it, whole.
Any other balance can note a "הפקדה" beside it in the editor
(`account_balances.contribution_minor`). Retyping today's balance keeps the noted amount,
because the editor fills it in. An Account updated through Positions has no row of its own
to note one on by hand; a Deposit notes its Contribution on the Positions it bought
(`position_balances.contribution_minor`), and retyping a Position's amount the same day keeps
it.

The תשואה section (`returns.ts`, `?from=&to=`) gives, per line, per Asset Class and in total:
the change, the Contributions, the return and, for a dollar line, the rate effect. Four rules
shape it:

- Contributions are counted between the two figures actually stated, not the two dates
  picked.
- A line that first has a figure inside the range arrives as a Contribution. One closed
  inside it leaves as a negative Contribution.
- Each date reads at its own rate (`rate-history.ts`: the latest Bank of Israel rate on or
  before it). A dollar line whose start date has no stored rate keeps its dollar figures and
  is left out of the shekel totals.
- RSU is left out with a note: the RSU page keeps no value for a past date. The domain
  already reads its vests and sales as Contributions.

### History feeds the rest of the app

The figures typed on מיפוי are the only history there is. `restatement.ts` (the Restatement
Adapter) builds, for any date, the Snapshot shape the analytics were written against: every
Account's latest balance on or before the date (Positions summed), each Project's latest
Valuation or else its Total Cost, RSU, and that date's own rate (`rateOn`), never the rate of
the day a figure was typed. An Account with no figure by the date has no line, not a zero
one, and one closed on the date is gone that day. The reading is named by its date
(`/net-worth?snapshot=2026-06-30`).

- **RSU on a past date** is the shares the RSU page's position held on that date at the latest
  sale or vest price recorded on or before it (decided 2026-12-05), so the trajectory does not
  jump when today's RSU lines appear.
- **The old category** is `derivedCategory(bucket, assetClass)`. A typed Account reads as a
  market figure unless it is real estate, and a Project reads at cost until a Valuation gives it
  that Valuation's basis.
- **Which dates.** `src/app/where-is-the-money/history.ts` gathers the sources once and reads
  every day a balance or a Position amount was typed, plus today. History begins with the
  first typed balance. Nothing is migrated from the Snapshot tables.

שווי נטו, the home page's reconciliation, the Annual Review and the Project page all read
through it, and their own analytics are unchanged. The
Annual Review restates 31 December (or today while the year is open). Its closing rate and
share price are seeded from the stored Bank of Israel rate and the RSU page's last recorded
price, and which reading the year closed on is no longer a frozen fact.

### The first מיפוי, retired

The first מיפוי was a history of Snapshots that had to be taken and then filled in
([ADR 0007](docs/adr/0007-where-is-the-money-keeps-dated-balances-per-account.md)). Its
screens — `/snapshots`, a snapshot's page, the comparison and `/accounts` — are gone. Their
routes redirect to `/where-is-the-money` (`next.config.ts`). The `snapshots`,
`snapshot_rates` and `snapshot_lines` tables, and `annual_reviews.closing_snapshot_id`, are
still in the database, untouched, and nothing writes them. `src/domain/snapshot` stays,
because the Snapshot shape is what the analytics read. The snapshot-era Earmarks (ייעודים)
were dropped with the old לוח תכנון, their one remaining reader.

## שווי נטו

`src/domain/networth/net-worth-analytics.ts` is the derived view over מיפוי's history, read
as restatements (above), and `/net-worth` renders it. Nothing on that screen is writable and no figure there is
stored. One control names the reading everything but the trajectory is read from, so no
figure is ambiguous about which reading it belongs to.

- **The trajectory** is every reading's total at *its own* date's rate, so the line does not
  redraw itself when today's rate moves. A reading with no rate for a currency it holds
  has no point at all: the line breaks there rather than plotting a total that quietly
  dropped the dollar accounts. Each row states how many of its lines were measured on the
  day, and a change across two different rates is labelled as such — separating what the
  money did from what the shekel did is the decomposition's work, below.
- **Exposure is what an asset *is*.** It is grouped by each Account's own currency and never
  by how the money that bought it was funded. A $104,000 stake is fully exposed even if two
  thirds of it began as shekels — the funding history is not consulted, and could not be:
  nothing in a reading records it.
- **Allocation states its target.** Every קטגוריה gets a row whether or not it holds
  anything, because a bucket targeted at 30% and holding nothing is the largest deviation
  the portfolio can have. A bucket with no target reads *לא נקבע יעד* rather than as a target
  of nothing, and the drift is a Money as well as a percentage — "9% under" is not
  actionable until it says how much money that is. Targets are read as they were set: a set
  adding to 97.5% says so, and nothing completes it to 100% behind the reader's back. CGM 2
  sits under נדל"ן by the household's decision, and the percentages read accordingly.
- **Growth is an assumption or it is absent.** Per [ADR 0003](docs/adr/0003-illiquid-assets-are-held-at-cost.md)
  a cost-held asset is never re-valued, so שווי נטו is read twice: as recorded, holding cost
  at cost, and with the household's appreciation assumption applied to the cost-held part
  only. Both travel together and the assumption travels with them, so the grown figure
  cannot be printed as though it were a measurement. Each asset grows from its own opening
  date in *whole* years — an asset held eleven months grows by nothing rather than by a
  fraction nobody can check — and the multiplier is exact: 3% for five years is
  `1.15927407430000000000` and not a float near it.
- **Concentration is named by account id**, not matched on a name, so renaming the Apple RSU
  account cannot make the concentration quietly read as zero. An account marked for the
  watch but absent from the reading is reported rather than counted as nothing.

### What a change was made of, and whether it holds

Between two readings, only three things can have happened: money went in or came out, what
was held moved, or the shekel moved. `decomposeChange` says how much of each, and
`/net-worth` prints it against the reading before the one being read.

The arithmetic is exact by construction. Each account is read three times — opening at the
opening rate, opening at the closing rate, closing at the closing rate — and the three
components are the consecutive differences, so they telescope to the change with nothing
left over at any rate, however awkward. The screen prints the leftover rather than asserting
there is none.

The split between market movement and money added is the one part that is *not* arithmetic.
Two readings record positions and not flows, and the household records no transfers, so
nothing in the data can say whether a fund rose or was paid into. It is therefore declared:
`/settings` names the accounts that move on their own, and everything else that moved reads
as money added. Not marking anything is the position the system starts from. An account held
at cost is refused the mark outright — per [ADR 0003](docs/adr/0003-illiquid-assets-are-held-at-cost.md)
nothing in it is priced, so its value changes only when more money goes in. An account that
opened or closed inside the period is money arriving or leaving whatever it is marked as: a
position nobody held cannot have grown.

`reconcileMoneyAdded` is then the check the spreadsheet never had: money added, against the
מאזן's own חיסכון for the same period. חיסכון is read through the Ledger, so it is the same
figure the מאזן screens show and cannot drift from them.

- **The period is the whole calendar months between the two readings.** A month the period
  only clips is named and left out — the ledger records months, and there is no part-month
  figure to take. Month ends and month firsts both read a month whole, so when the household
  updates a balance does not decide what may be compared. A period holding no whole month says
  so instead of comparing against half a month nobody recorded.
- **The residual is displayed, never absorbed.** Less arrived than was saved: money left
  without being written down. More arrived than was saved: an income nobody recorded, or
  movement in an account nobody marked as floating. Both readings are stated on the screen,
  and months that are only half recorded are named beside them, because an unfinished month
  understates its own חיסכון and can look exactly like a leak.
- **It is on the dashboard**, not only on a detail screen — a discrepancy nobody passes is a
  discrepancy nobody finds. The dashboard reconciles the latest reading against the nearest
  earlier one the מאזן can answer for, so a weekly cadence does not switch the check off, and
  it names the period it used. It says just as plainly when the two agree: a check that is
  only visible when it fails teaches nobody that it is running.

### Settings

`/settings` holds the household's own dials: the appreciation assumption, the רצוי
allocation targets, which accounts the concentration is watched on, which accounts move
with a market, the GP window the RSU screen estimates over, the two tax rates a sale can
meet, and what the broker and the trustee charge.

None of it is a measurement, which is exactly why none of it is a constant in the code — a
rate that can only move by shipping a deploy stops reading as an assumption and starts
reading as a fact. Percentages are stored as whole basis points for the same reason money is
stored in minor units, and a bucket left blank is stored as no target at all rather than as
a target of zero.

## נכסים ופרוייקטים

`src/domain/projects/projects.ts` holds the closed pot, and `/projects` reads it. A Project
is a pot with one currency — a pot has one size, so it has one currency — and three rules
give it its shape:

- **Funding Legs fill it, and nothing else does.** A leg records one source in the currency
  it was actually paid in: CGM 1 was funded by 109,800₪ out of the current account and by
  $69,000 of Apple RSU. Putting more money in is adding a leg, so a pot cannot be topped up
  without it being written down where from.
- **Expenses are drawn out of it.** `יתרה = Σ(legs) − Σ(expenses)`, computed on every read
  with nowhere to write it, so no sequence of operations can leave the balance disagreeing
  with the rows beneath it. An expense larger than the balance is refused before it is
  written — the overdrawn state never exists, not even inside a transaction — and so is
  removing a leg the pot has already spent against, which is the same broken state reached
  from the other side.
- **A rate is recorded where a conversion happened, and nowhere else.** A leg already in the
  pot's currency converted nothing and carries no rate; a rate beside it would be a number
  nobody used. The database holds the same rule as a trigger, because it needs the project's
  own currency and a column check cannot reach it.

From those comes the **effective rate**: the shekels on one side of the conversions this
project actually took and the dollars on the other, and the shekels-per-dollar those imply.
It is derived from the recorded amounts rather than averaged out of the rate fields, so
dividing one by the other reproduces the shekel total exactly — and two shekel legs
converted at 4.00 and at 3.00 blend to 3.4286, which is what they cost, not to the 3.50 an
average of the rates would claim. Legs that were already in the pot's currency are not in it
at all: money that was already dollars was never bought.

The rate is shown against today's, and the screen says only what the two numbers are. Which
of them is the good one depends on which way the money went — dollars bought with shekels
want a low rate, dollars sold for shekels want a high one — so the direction is stated and
the reader is not told what to feel about it. A difference smaller than the four decimals on
screen reads as "the same rate", because the effective figure is derived from amounts rounded
to the agora and can sit a fraction of a ten-thousandth from the rate that produced it.

**Deal Terms** are what the sponsor's paperwork stated — target return in whole basis points,
hold period in months, the distribution pattern in the sponsor's own words, and which
document it was read off. A promise and not a measurement: nothing in the system is derived
from them.

Per [ADR 0003](docs/adr/0003-illiquid-assets-are-held-at-cost.md) a project's value in מיפוי
is its **total cost** and stays there as the expense ledger is spent down: CGM 1 reads
$99,082.19 with $77,894.19 already deployed, because converting cash into property moves
money inside the same pot. Naming the account that carries the project lets the screen state
what that account should read and report it when it does not — it never writes into the
snapshot, because a project's value in מיפוי is a figure a person states.

### בתכנון

A **Planned Project** (`src/domain/projects/planned-project.ts`) is a Project before צור
פרויקט, in its own table (`planned_projects`) so that no reader of `projects` — מיפוי,
שווי נטו, the Annual Review — can show a plan by mistake. `/projects` lists them under
"בתכנון", above the existing Projects; each has a page at `/projects/planned/[id]` with
three figures (דרוש, מכוסה, חסר), one bar coloured by source, and the sources, all
written in dialogs that answer rather than redirect (`planned/dialogs.tsx`).

Its **Funding Sources** (`funding_sources`) are of five kinds, each in its own currency:

- **תוכנית חיסכון** creates a real Savings Plan linked to the Planned Project
  (`savings_plans.planned_project_id`), named after it, with monthly × months as its
  target. It is in החודש like any other plan, carries a "פרויקט" tag, and has no משיכה of
  its own — `withdraw()` refuses it. The source stores no amount: it reads the plan's.
- **משיכה מקרן** is the Planned Project's Earmark on that fund, no more than the fund's
  פנוי. It is the source itself, so it shows on the fund's bar on חסכונות and on מיפוי as
  "CGM 3 · בתכנון", and an assignment of פנוי counts it.
- **מכירת RSU** names one of מיפוי's two RSU lines and a gross amount up to its value; it
  brings that amount less the line's rate from `settings` (capital gains for עברו
  שנתיים, ordinary income otherwise), applied once.
- **הלוואה** and **אחר**.

Covered and missing are read at a rate that is handed in and named — today's Bank of
Israel שער יציג from `readUsdRate`, shown beside the figures with its date. Without a Bank
of Israel rate, a source in another currency is counted nowhere and the page says so.

Deleting a Planned Project removes its sources: a fund's Earmark returns to פנוי, and its
Savings Plans become ordinary ones that keep their money.

## מחשבון RSU

`src/domain/rsu/rsu-position.ts` holds the position and `/rsu` reads it. A **Grant** is what
the paperwork awarded; a **Vest** is a slice of it becoming the household's, on a date at a
price; a **Sale** is shares leaving one named vest. A vest with shares still in it is a
**Lot**, and a lot is the unit everything is answered in, because a lot is the unit tax is
answered in.

Nothing on the screen is stored. Every share count and every qualification is derived on each
read, which is why the reading date is a control rather than a fixed "today": the same rows
read on two days give two answers, and for a boundary whose only input is the passage of time
that is the correct behaviour.

- **Qualification is derived, never stored.** A lot is Qualified when סעיף 102's twenty-four
  months from its *grant* date have run — `granted_on` plus 24 months, computed in months and
  not in days, so a leap year cannot move it and a grant made on 29 February qualifies on the
  28th. There is no flag to go stale, and therefore no sweep that could fail and price an
  early sale as though the clock had finished. Verified live across the day before, the day
  of and the day after, with nothing written between the three reads.
- **A future vest is not a position.** Vests are recorded ahead of their date so the forecast
  has something to work with, and they are held out of every figure until that date arrives.
  Nothing marks them: the position compares their date to the day it is read on.
- **A sale names its lot.** Which lot shares left decides how they are taxed, so a sale
  without one would be a question rather than a record. It reduces that lot and no other, and
  one larger than the lot holds is refused before it is written — the same shape as an
  overdrawing project expense. Vests are checked against their grant's own total the same way.

A **price per share is not money.** GP 149.4219 is a real figure off a real statement and
cents cannot hold it, so a price is an exact integer count of ten-thousandths with its own
currency — the same idea as minor units, one scale finer. It becomes a `Money` only when
multiplied by a whole number of shares, rounded once at the end rather than in every share.

### GP, and the window it rests on

A grant's GP is one of two different kinds of thing, and the system never lets them read
alike. **Stated** means read off an ESOP document: a fact. **Estimated** means averaged out
of closes over a window: not one. An estimate carries the window and the sample size that
produced it, so it cannot be printed anywhere as though somebody had measured it, and one
component renders every GP on the screen so there is no second path that could forget.

The window is a `/settings` dial rather than a constant, because *which* window סעיף 102
means is the open question this area waits on. Both candidate rules are the same shape with
different numbers in it — the household's sheet averages 15 calendar days either side of the
grant including the grant day; סעיף 102 is generally applied as the 30 trading days
*preceding* it. The system starts from the latter. On the trading basis the pasted closes
themselves are the calendar, so "the thirty preceding sessions" counts rows and skips
weekends, while the calendar basis counts dates and a shut market simply shortens the sample.

Changing the window does not rewrite a figure already taken: an estimate keeps the window it
was taken under, and `/rsu` flags it as taken under a different one. Correcting the setting
corrects the next reading, and says which older ones are owed a recomputation.

### What a sale costs, under both treatments

`src/domain/rsu/rsu-tax.ts` is the gap the spreadsheet could not express. It priced one
outcome — GP as ordinary income and the appreciation above it at the capital-gains rate,
which is correct *once* the 24 months have run — and had no way to say what selling early
costs. Both treatments are here, and neither is ever chosen by hand:

- **The treatment comes from the lot's own clock.** `treatmentOn` asks the grant date and
  the *sale* date and nothing else — never the lot's `qualified`, which is a fact about the
  day the position was read. Verified live on one lot with nothing written between the two
  reads: sold on 1 June 2025 it is an early sale taxed on the whole $5,320.00, and sold on
  11 August 2026 it is $2,839.02 of ordinary income against a $2,480.98 gain. That the same
  function answers both is what makes *what is waiting worth* a question it can answer by
  asking itself twice, at the same price, so the difference is the clock and not a guess
  about the share price.
- **A sale is priced or it is refused.** A Qualified lot out of a grant with no GP recorded
  cannot be split into work income and gain at all, so `/rsu` says so instead of putting a
  number on the screen that rests on nothing. Where the price has fallen *below* GP the
  whole of the proceeds is ordinary income and the gain is nought — a work-income component
  larger than the money received would tax income nobody got — and the row says that is why.
- **The rates are the household's.** 62.17% and 25% are its reading of סעיף 102, and a
  reading belongs in `/settings` rather than in a constant. Every figure names the two rates
  that produced it.
- **Fees come off the net and never off the base.** A commission is money that did not
  arrive, not income nobody earned; taking it off the taxable base would reduce a tax on a
  figure the tax authority never saw reduced, and would make "what was taxed" and "what
  arrived" impossible to read apart. They are charged once over a whole sale rather than per
  lot, because a flat commission on one sale is one commission however many lots the shares
  came out of. Verified live: $0.01 a share, $15.00 flat and 0.5% to the trustee took
  $41.79 off a $2,934.73 net and left the $2,385.27 of tax exactly where it was.

Shares are drawn from the oldest lot first. That is a *stated convention* and not an
optimisation — which lots are cheapest to sell is Phase 14's question, and it answers it by
handing a different list to the same function, so the tax arithmetic never has to know how
the lots were chosen. Asking for more shares than are held fills what it can and reports the
shortfall rather than refusing the question.

The net is reported in dollars and in shekels, at the latest stored rate, which is named and
dated beside the figure. Where no rate is stored the net stays in dollars and the screen
says why, rather than converting at one nobody quoted.

**One row does not reproduce.** The household's own sheet states that 19 shares at $280 with
GP 149.4219 yield tax $2,385.14 and net $2,934.67; this module produces $2,385.27 and
$2,934.73. The gap is reconstructible to the cent and it is not rounding:
`5,320.00 − 2,385.14 − 2,934.67 = 0.19`, a cent a share of selling cost, and taking that
$0.19 off the *ordinary-income base* before the 62.17% gives 2,385.1442 — the sheet's tax to
the cent, and then its net to the cent. Nothing else fits both figures at 62.17% and 25%. So
the sheet deducted the selling cost from what it taxed, which is the one thing the PRD names
as wrong; the remaining agora is that each component here is a real amount rounded to the
cent once, where the sheet carried unrounded floats into a single total. Reproducing the
sheet exactly would mean reproducing that, and this does not.

## חסכונות

`/savings` is חסכונות ([ADR 0008](docs/adr/0008-marked-movements-write-dated-balances.md),
[plan](plans/savings-and-planned-projects.md)). Its unit is the **Savings Plan**
(`src/domain/savings/savings-plan.ts`): a name, and optionally a monthly amount, a target, a
number of months and what was already saved in each fund, starting in the month it is
created. What a plan has saved is the sum of its own movements (`savings_movements`), so a
fund's growth never moves it. A plan with a target reads "X / Y · חודש n מתוך m" with a bar;
one without reads "הופקדו X מאז …" with a small cumulative line. A plan is created, edited,
withdrawn and deleted in dialogs on the page itself (`plan-dialogs.tsx`, on the shared
`Sheet` in `src/components/sheet.tsx`); their actions answer with a result instead of
redirecting, so a refusal shows in the dialog and nothing typed is lost.

The page opens on **החודש** (`the-month.ts`), the monthly ritual:

1. **The עו"ש.** Which Account it is is chosen once (`settings`, key
   `savings.source_account_id`). Deposits are greyed and refused until it has a balance dated
   this month — typed here or on מיפוי, which write the same row.
2. **The deposits.** One row per active plan, prefilled with its monthly amount. Confirming a
   row is a **Deposit** (`deposit.ts`): the fund rises by X with +X noted as a Contribution,
   the עו"ש falls by X with −X noted, and the row then reads "עו"ש A ← B". A brokerage row —
   an Account with Positions — opens into one field per Position, with last month's amount
   as a grey hint, the typed total against the plan's amount, and a field to add an index
   fund. It is refused while none of the Account's Positions has an amount, because until
   then the Account still reads its own typed balance. "אשר הכל" confirms every row with an
   amount and skips a brokerage row nobody typed into; each Deposit reads the balances the
   one before it left, inside one transaction. A Deposit larger than what the עו"ש holds
   is refused, and since "אשר הכל" is one transaction, one such row stops the whole tap.

Above them: נחסך לפי המאזן (the month's household Saving, or "המאזן עוד לא מלא" while the
month is not complete), מתוכנן, and נשאר בעו"ש — the עו"ש now less the monthly amount of
every row not yet deposited. Below nought it reads חסר בעו"ש, with what is missing.

A Deposit on a day that already has a row adds to it, so one row per Account (or Position)
per day still holds. **Undo** works on this month's Deposits only and subtracts what the
Deposit added; after a later typed balance it removes only the Contribution, and a row the
Deposit created, left with nothing noted, is removed. `savings_movement_rows` records which
rows each Deposit touched and whether it created them. A Deposit writes no Entry —
`src/domain/savings/savings-writes-no-entry.test.ts` reads the area off disk to keep it so.

The old לוח תכנון — Scenarios, Funding Plans, the comparison, patterns and scenario Deal
Terms — is gone with its tables and data; `/planning` redirects here.
