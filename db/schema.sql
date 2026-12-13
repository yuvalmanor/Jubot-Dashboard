-- Jubot schema.
--
-- Amounts are integer minor units with an explicit currency code. Never a float,
-- never a bare number. `numeric` is deliberately not used for money: the domain
-- owns the arithmetic (see src/domain/money), and the database's job is to hand
-- back exactly what was stored.

create table if not exists money_settings (
  key          text        primary key,
  label_he     text        not null,
  amount_minor bigint      not null,
  currency     text        not null check (char_length(currency) = 3),
  updated_at   timestamptz not null default now()
);

comment on column money_settings.amount_minor is
  'Integer minor units (agorot / cents). Meaningless without the currency column.';

-- The household's own dials: the appreciation assumption, the רצוי allocation
-- targets, and which accounts a concentration is watched on. Later phases add the
-- GP window, fee rates and tax rates here.
--
-- Every value is text and every one of them is parsed and validated by a domain
-- module before anything reads it (see src/db/settings.ts). A setting is a number
-- somebody chose, so it must be changeable without a deploy — a rate that can only
-- move by shipping code becomes a constant by accident, and then a fact.
create table if not exists settings (
  key        text        primary key,
  value      text        not null,
  updated_at timestamptz not null default now()
);

-- Rates are dated because a converted figure must always be reproducible. A
-- historical reading never re-converts at today's rate.
create table if not exists fx_rates (
  base       char(3)        not null,
  quote      char(3)        not null,
  rate       numeric(18, 6) not null check (rate > 0),
  as_of      date           not null,
  primary key (base, quote, as_of)
);

-- Where a rate came from. `boi` is Bank of Israel's שער יציג, fetched when מיפוי is
-- read; null is anything else — typed, or the seed's placeholder. מיפוי fetches
-- until today has a `boi` row, so a placeholder can never stand in for the real rate.
alter table fx_rates add column if not exists source text check (source in ('boi'));

-- --------------------------------------------------------------------------
-- מאזן הכנסות-הוצאות
-- --------------------------------------------------------------------------

-- Exactly two rows, ever. `email` is what links a Google sign-in to a Person; it
-- must hold the two real addresses on a deployed instance (see README).
create table if not exists people (
  id           text primary key,
  display_name text not null,
  email        text not null unique
);

-- A Household Category has its own name, independent of the personal names
-- feeding it. It has no amounts: it is the sum of its Personal Categories.
create table if not exists household_categories (
  id   uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('income', 'expense')),
  unique (name, type),
  -- Referenced by category_assignments so an assignment cannot join a הכנסה to
  -- a הוצאה. The type is part of the key, not merely checked alongside it.
  unique (id, type)
);

-- מעקב תעריפים: whether this line appears in the Rate Watch panel below the year
-- grid. A flag over the taxonomy and not over the money — nothing derived from it
-- is ever added to a מאזן total, because the amounts it points at are already
-- counted there.
alter table household_categories add column if not exists watched boolean not null default false;

-- The Group a household line is marked as belonging to — הוצאות קבועות, חשבונות.
-- A name and nothing else: there is no table of groups, because a group exists
-- exactly as long as a line carries its name. Like `watched` it is a flag over
-- the taxonomy and not over the money — it decides which rows are drawn together
-- in the table and which wedges are drawn as one in the chart, and no total
-- anywhere reads differently because of it.
alter table household_categories add column if not exists "group" text;

-- Owned by exactly one Person, using that Person's own naming. Retirement is a
-- lifespan (active_until), never a delete — history must keep resolving.
create table if not exists personal_categories (
  id           uuid primary key default gen_random_uuid(),
  person_id    text not null references people (id),
  name         text not null,
  type         text not null check (type in ('income', 'expense')),
  active_from  date not null,
  active_until date,
  check (active_until is null or active_until >= active_from),
  unique (person_id, name),
  unique (id, type)
);

-- Many Personal Categories to one Household Category. The primary key is what
-- makes it "at most one"; the deferred trigger below is what makes it "exactly
-- one" — no personal category may be unassigned in any committed state.
create table if not exists category_assignments (
  personal_category_id  uuid not null primary key,
  household_category_id uuid not null,
  type                  text not null check (type in ('income', 'expense')),
  foreign key (personal_category_id, type)
    references personal_categories (id, type) on delete cascade,
  foreign key (household_category_id, type)
    references household_categories (id, type)
);

create index if not exists category_assignments_household_idx
  on category_assignments (household_category_id);

create or replace function jubot_personal_category_is_assigned() returns trigger as $fn$
begin
  if exists (select 1 from personal_categories where id = new.id)
     and not exists (select 1 from category_assignments where personal_category_id = new.id)
  then
    raise exception 'personal category % has no household category', new.id
      using errcode = 'integrity_constraint_violation';
  end if;
  return null;
end;
$fn$ language plpgsql;

create or replace function jubot_assignment_removal_leaves_none() returns trigger as $fn$
begin
  if exists (select 1 from personal_categories where id = old.personal_category_id)
     and not exists (select 1 from category_assignments where personal_category_id = old.personal_category_id)
  then
    raise exception 'personal category % was left with no household category', old.personal_category_id
      using errcode = 'integrity_constraint_violation';
  end if;
  return null;
end;
$fn$ language plpgsql;

-- Deferred to commit, so a category and its assignment can be written in either
-- order inside one transaction — but never land apart.
do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'personal_category_must_be_assigned') then
    create constraint trigger personal_category_must_be_assigned
      after insert on personal_categories
      deferrable initially deferred
      for each row execute function jubot_personal_category_is_assigned();
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'assignment_removal_must_reassign') then
    create constraint trigger assignment_removal_must_reassign
      after delete on category_assignments
      deferrable initially deferred
      for each row execute function jubot_assignment_removal_leaves_none();
  end if;
end;
$do$;

-- One amount for one Personal Category in one real calendar month. There are no
-- year boundaries: 2024-12 and 2025-01 are adjacent rows in one ledger.
--
-- ADR 0001: a category-month is either entered here or derived from dated
-- transactions, never both. Transactions have no producer yet; when they arrive
-- they get their own table and the accessor in src/domain/ledger hides which
-- applies. Nothing may write a row here for a month that has transactions.
create table if not exists entries (
  personal_category_id uuid        not null references personal_categories (id),
  year                 smallint    not null check (year between 2000 and 2100),
  month                smallint    not null check (month between 1 and 12),
  amount_minor         bigint      not null,
  currency             text        not null check (char_length(currency) = 3),
  updated_at           timestamptz not null default now(),
  primary key (personal_category_id, year, month)
);

comment on table entries is
  'The atomic record of the מאזן. A missing row is a month not recorded, which is '
  'not the same fact as a row holding zero.';

create index if not exists entries_month_idx on entries (year, month);

-- --------------------------------------------------------------------------
-- מעקב תעריפים
-- --------------------------------------------------------------------------

-- פריט שנתי — a named thing billed about once a year and typed by hand: ביטוח רכב
-- מקיף, רו"ח, רישוי. It belongs to the Household and to no Person, which is a
-- deliberate exception to "every household-level number is derived from
-- Person-level data" — these are not מאזן figures at all. Retirement is a
-- lifespan (`ended_on`), never a delete: the price history that was the point of
-- tracking the thing must survive the thing.
--
-- **Nothing here is money the מאזן does not already count.** When the car
-- insurance is paid, that shekel is typed into a Personal Category and counted by
-- the grid. These rows are the *breakdown* of it, so no reading of them is ever
-- added to סה"כ הוצאות and no total is printed across this table and the ledger.
create table if not exists rate_watch_items (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  started_on date not null,
  ended_on   date,
  check (ended_on is null or ended_on >= started_on)
);

comment on column rate_watch_items.started_on is
  'Where the item''s price history begins — the earliest Renewal recorded against '
  'it. A year before this is a year the item did not exist, which is a different '
  'fact from a year it was not renewed in.';

-- חידוש — one Annual Item's price on one date.
--
-- The amount is the **policy total**, whatever number of תשלומים it was actually
-- billed in, because that is the figure being negotiated.
--
-- There is deliberately no `year` column: the year a figure belongs to is derived
-- from `renewed_on`, so a September renewal cannot be filed under the wrong year
-- by hand. The composite primary key is what permits two renewals inside one
-- calendar year — a policy that slips from December to January must not overwrite
-- anything — while making one item's price on one day unambiguous.
create table if not exists rate_watch_renewals (
  item_id      uuid   not null references rate_watch_items (id) on delete cascade,
  renewed_on   date   not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text   not null check (char_length(currency) = 3),
  primary key (item_id, renewed_on)
);

-- --------------------------------------------------------------------------
-- מיפוי
-- --------------------------------------------------------------------------

-- A single place value is held. Belongs to a Person, carries a native currency,
-- and must state how its value was arrived at — `value_basis` is `not null` with
-- no default, so an account whose provenance nobody chose cannot be written.
--
-- Closing is a lifespan (`closed_on`), never a delete: every snapshot the account
-- appears in must keep resolving.
create table if not exists accounts (
  id          uuid primary key default gen_random_uuid(),
  person_id   text not null references people (id),
  name        text not null,
  currency    text not null check (char_length(currency) = 3),
  value_basis text not null check (value_basis in ('market', 'cost', 'estimate')),
  category    text not null check (category in ('liquid', 'investments', 'pension', 'property')),
  asset_kind  text not null,
  opened_on   date not null,
  closed_on   date,
  check (closed_on is null or closed_on >= opened_on),
  unique (person_id, name),
  -- Referenced by the dated balances, so a balance cannot be stated in a currency
  -- the account is not held in. The currency is part of the key, not merely
  -- checked beside it.
  unique (id, currency)
);

-- For databases created before the constraint above existed: it is what the
-- composite foreign keys below need, and `create table if not exists` will not add
-- it to a table that is already there.
do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_id_currency_key') then
    alter table accounts add constraint accounts_id_currency_key unique (id, currency);
  end if;
end;
$do$;

comment on column accounts.category is
  'קטגוריה — the rollup bucket (נזילות / השקעות / פנסיה / נדל"ן). Closed, because a '
  'rollup over free text is one typo away from being wrong.';
comment on column accounts.asset_kind is
  'סוג נכס — the finer grouping, in the household''s own words.';

-- --------------------------------------------------------------------------
-- Where Is The Money (מיפוי) — Accounts as a dashboard of current balances
-- (ADR 0007). Every statement below is an idempotent addition.
-- --------------------------------------------------------------------------

-- Bucket is what an Account is *for*; Asset Class is what its money is *in*. They
-- are independent: a Company's Mercury account is נזילות by Bucket and נדל"ן by
-- Asset Class. Both are closed sets.
alter table accounts add column if not exists bucket text
  check (bucket in ('liquid', 'investments', 'pension'));
alter table accounts add column if not exists asset_class text
  check (asset_class in ('cash', 'capital_market', 'real_estate'));

-- The Account Holder is a label on a personal account; a Company's account has
-- none. Value Basis now belongs to a Valuation's source, not to every Account.
alter table accounts alter column person_id drop not null;
alter table accounts alter column value_basis drop not null;

comment on column accounts.person_id is
  'על שם — the Account Holder of a personal account. Null for a Company''s account. '
  'A label, never a split.';

-- `category` stays until the old screens retire, and it is always the value derived
-- from Bucket and Asset Class (the mapping in src/domain/where-is-the-money/account.ts).
-- A writer that knows only the old category — the old /accounts page, the demo
-- loader — leaves Bucket and Asset Class to be filled from it, by the same table the
-- backfill uses; changing only the category re-derives them. Otherwise the category
-- follows them, so the two descriptions of an Account can never disagree.
create or replace function jubot_account_bucket_and_category() returns trigger as $fn$
begin
  if new.bucket is null or new.asset_class is null
     or (tg_op = 'UPDATE'
         and new.category is distinct from old.category
         and new.bucket is not distinct from old.bucket
         and new.asset_class is not distinct from old.asset_class) then
    new.bucket := case new.category
                    when 'liquid'   then 'liquid'
                    when 'pension'  then 'pension'
                    else 'investments'
                  end;
    new.asset_class := case new.category
                         when 'liquid'   then 'cash'
                         when 'property' then 'real_estate'
                         else 'capital_market'
                       end;
  end if;
  new.category := case
                    when new.bucket = 'liquid'           then 'liquid'
                    when new.bucket = 'pension'          then 'pension'
                    when new.asset_class = 'real_estate' then 'property'
                    else 'investments'
                  end;
  return new;
end;
$fn$ language plpgsql;

do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'account_bucket_and_category_agree') then
    create trigger account_bucket_and_category_agree
      before insert or update on accounts
      for each row execute function jubot_account_bucket_and_category();
  end if;
end;
$do$;

-- Backfill. The trigger above does the mapping; touching the rows is what runs it.
update accounts set category = category where bucket is null or asset_class is null;

alter table accounts alter column bucket set not null;
alter table accounts alter column asset_class set not null;

-- The history beneath the page. One row per Account per day: a second update on the
-- same day replaces the first, so a typing error costs nothing. Rows are never
-- deleted — closing an Account leaves its history exactly where it was.
create table if not exists account_balances (
  account_id         uuid   not null references accounts (id),
  "on"               date   not null,
  amount_minor       bigint not null,
  currency           text   not null check (char_length(currency) = 3),
  contribution_minor bigint,
  primary key (account_id, "on"),
  -- A balance is in its Account's own currency, held by the key rather than by a
  -- check anyone can forget.
  foreign key (account_id, currency) references accounts (id, currency)
);

comment on column account_balances.contribution_minor is
  'הפקדה — how much of this update was money put in, in the balance''s currency. '
  'Null when nothing was noted.';

-- A complete dated restatement of every Account. `taken_on` is unique so "the
-- previous snapshot" is never ambiguous; there is no cadence beyond that.
--
-- `rsu_price_*` is the share price the reading was taken at, held here for exactly
-- the reason `snapshot_rates` holds the exchange rate: it is a dated fact about the
-- world, and the account it values must keep reading as it read on the day. The RSU
-- account's balance is derived from it and the position's own share count — never
-- typed — so the holding cannot be maintained in two places and drift, which is
-- what the sheet's hardcoded 3.602 did against מיפוי's live rate.
create table if not exists snapshots (
  id         uuid        primary key default gen_random_uuid(),
  taken_on   date        not null unique,
  note       text,
  rsu_price_ten_thousandths bigint check (rsu_price_ten_thousandths >= 0),
  rsu_price_currency        text   check (char_length(rsu_price_currency) = 3),
  created_at timestamptz not null default now(),
  -- The figure and its currency arrive together or not at all, as everywhere else.
  constraint snapshots_rsu_price_has_currency
    check ((rsu_price_ten_thousandths is null) = (rsu_price_currency is null))
);

-- The two columns above landed after the first snapshots were taken.
alter table snapshots add column if not exists rsu_price_ten_thousandths bigint;
alter table snapshots add column if not exists rsu_price_currency        text;

do $do$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'snapshots_rsu_price_has_currency'
  ) then
    alter table snapshots add constraint snapshots_rsu_price_has_currency
      check ((rsu_price_ten_thousandths is null) = (rsu_price_currency is null));
  end if;
end;
$do$;

comment on column snapshots.rsu_price_ten_thousandths is
  'The share price this reading was taken at, in integer ten-thousandths — the same '
  'scale a GP is held at, because cents cannot hold 149.4219. A dated fact, stored '
  'on the snapshot the way its exchange rate is, so re-reading it never re-prices.';

-- The snapshot's own rate. The primary key is what makes it exactly one per pair,
-- so every dollar figure inside one snapshot converts identically — and a
-- historical snapshot never re-converts at today's rate.
create table if not exists snapshot_rates (
  snapshot_id uuid           not null references snapshots (id) on delete cascade,
  base        char(3)        not null,
  quote       char(3)        not null,
  rate        numeric(18, 6) not null check (rate > 0),
  check (base <> quote),
  primary key (snapshot_id, base, quote)
);

-- One row per Account open on the snapshot's date. `source` says whether anyone
-- stated this figure at that date; `measured_on` says when it was last stated at
-- all, and is null for an account nobody has ever valued.
create table if not exists snapshot_lines (
  snapshot_id  uuid   not null references snapshots (id) on delete cascade,
  account_id   uuid   not null references accounts (id),
  amount_minor bigint not null,
  currency     text   not null check (char_length(currency) = 3),
  source       text   not null check (source in ('entered', 'carried')),
  measured_on  date,
  primary key (snapshot_id, account_id)
);

create index if not exists snapshot_lines_account_idx on snapshot_lines (account_id);

-- `source` and `measured_on` must agree, or a line could claim to be measured on
-- a day nobody measured it. The check needs the snapshot's own date, which a
-- column check cannot reach, so it is a trigger. The foreign key guarantees the
-- snapshot row already exists by the time this runs.
create or replace function jubot_snapshot_line_source_agrees() returns trigger as $fn$
declare
  snapshot_date date;
begin
  select taken_on into snapshot_date from snapshots where id = new.snapshot_id;

  if new.source = 'entered' and new.measured_on is distinct from snapshot_date then
    raise exception 'snapshot line % is entered but not measured on %', new.account_id, snapshot_date
      using errcode = 'integrity_constraint_violation';
  end if;

  if new.source = 'carried' and new.measured_on is not null and new.measured_on >= snapshot_date then
    raise exception 'snapshot line % is carried but claims a measurement on %', new.account_id, new.measured_on
      using errcode = 'integrity_constraint_violation';
  end if;

  return null;
end;
$fn$ language plpgsql;

do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'snapshot_line_source_must_agree') then
    create constraint trigger snapshot_line_source_must_agree
      after insert or update on snapshot_lines
      for each row execute function jubot_snapshot_line_source_agrees();
  end if;
end;
$do$;

-- --------------------------------------------------------------------------
-- החזקות וייעודים
-- --------------------------------------------------------------------------

-- החזקה — what an Account is invested in. There is deliberately no amount here:
-- how much an account holds is a fact with a date on it, and that is what a
-- snapshot line is. A figure stored beside one would drift from it exactly the
-- way the sheet's שקל table drifted from its דולר table.
create table if not exists positions (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts (id),
  security_id text,
  name        text not null,
  unique (account_id, name)
);

comment on column positions.security_id is
  'The number the fund or exchange states — 1159235. Kept as written, in English.';


-- --------------------------------------------------------------------------
-- נכסים ופרוייקטים
-- --------------------------------------------------------------------------

-- A closed pot of capital. `currency` is what the pot is denominated in — a pot
-- has one size, so it has one currency — and every leg and expense is read into
-- it. `account_id` names the מיפוי account that carries the project's value, so
-- the cost below can be read against what the snapshot actually records; per ADR
-- 0003 nothing here writes into that account.
create table if not exists projects (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  currency   text not null check (char_length(currency) = 3),
  account_id uuid references accounts (id),
  started_on date not null
);

-- רגל מימון — one source that funded the project, in the currency it was actually
-- paid in. The pot's cost is the sum of these rows, so adding money to a project
-- is inserting one and never editing a total.
--
-- `usd_ils_rate` is the rate that was actually used, quoted USD/ILS in both
-- directions so one number can never be read as two. It is null exactly when the
-- leg was already in the pot's currency and converted nothing; the trigger below
-- is what holds that, because a rate beside money that never changed currency is
-- a number nobody used.
create table if not exists funding_legs (
  id           uuid   primary key default gen_random_uuid(),
  project_id   uuid   not null references projects (id) on delete cascade,
  source       text   not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text   not null check (char_length(currency) = 3),
  usd_ils_rate numeric(18, 6) check (usd_ils_rate > 0),
  paid_on      date   not null
);

create index if not exists funding_legs_project_idx on funding_legs (project_id);

-- הוצאת פרוייקט — money drawn *out of* the קופה. There is no shape in which one of
-- these adds to what is available: `יתרה = Σ(legs) + Σ(rolled) − Σ(expenses)` is
-- computed on read and stored nowhere, and an expense that would overdraw the
-- קופה is refused by the domain before it reaches here.
create table if not exists project_expenses (
  id           uuid   primary key default gen_random_uuid(),
  project_id   uuid   not null references projects (id) on delete cascade,
  description  text   not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text   not null check (char_length(currency) = 3),
  usd_ils_rate numeric(18, 6) check (usd_ils_rate > 0),
  paid_on      date   not null
);

create index if not exists project_expenses_project_idx on project_expenses (project_id);

-- חלוקה — the project paying money back, and where that money went.
--
-- `account_id` is the Account it landed in, and is null exactly when the
-- distribution was rolled back into the קופה instead. The check below is what
-- holds that: a row that left the project without saying where it went is a
-- shekel nobody can find, and a rolled row naming an account would be claiming
-- the money is in two places.
--
-- Naming an account credits nothing. A Snapshot is taken by hand, and one entry
-- writing a figure into two places is the double-count this column exists to
-- make visible rather than to perform.
--
-- A rolled row raises what the קופה can deploy — `יתרה = Σ(legs) + Σ(rolled) −
-- Σ(expenses)` — and is still not a funding leg: a leg is capital from outside
-- and sets the effective rate, and profit the project made is neither.
create table if not exists project_distributions (
  id           uuid   primary key default gen_random_uuid(),
  project_id   uuid   not null references projects (id) on delete cascade,
  description  text   not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text   not null check (char_length(currency) = 3),
  usd_ils_rate numeric(18, 6) check (usd_ils_rate > 0),
  rolled       boolean not null,
  account_id   uuid references accounts (id),
  paid_on      date   not null,
  constraint project_distribution_destination_is_one_of_two
    check (rolled = (account_id is null))
);

create index if not exists project_distributions_project_idx
  on project_distributions (project_id);

-- A rate is recorded where a conversion happened and nowhere else. The rule needs
-- the project's own currency, which a column check cannot reach, so it is a
-- trigger — the same shape as the snapshot line's source check.
create or replace function jubot_pot_movement_rate_agrees() returns trigger as $fn$
declare
  pot_currency text;
begin
  select currency into pot_currency from projects where id = new.project_id;

  if new.currency = pot_currency and new.usd_ils_rate is not null then
    raise exception 'row % is already in the pot''s currency and converted nothing, yet records a rate', new.id
      using errcode = 'integrity_constraint_violation';
  end if;

  if new.currency <> pot_currency and new.usd_ils_rate is null then
    raise exception 'row % is in % against a % pot and must record the rate that was used', new.id, new.currency, pot_currency
      using errcode = 'integrity_constraint_violation';
  end if;

  return null;
end;
$fn$ language plpgsql;

do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'funding_leg_rate_must_agree') then
    create constraint trigger funding_leg_rate_must_agree
      after insert or update on funding_legs
      for each row execute function jubot_pot_movement_rate_agrees();
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'project_expense_rate_must_agree') then
    create constraint trigger project_expense_rate_must_agree
      after insert or update on project_expenses
      for each row execute function jubot_pot_movement_rate_agrees();
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'project_distribution_rate_must_agree') then
    create constraint trigger project_distribution_rate_must_agree
      after insert or update on project_distributions
      for each row execute function jubot_pot_movement_rate_agrees();
  end if;
end;
$do$;

-- עדכון שווי — one figure somebody stated about a project, on a date, from a
-- source. Per ADR 0005, which supersedes 0003's "held at cost, full stop".
--
-- An event and never a rate: nothing interpolates between two rows and nothing
-- projects one forward. A sponsor reporting 20% growth over the last year is one
-- row dated to that report.
--
-- `source` is `not null` and non-blank on purpose. מיפוי moves when a row lands
-- here, so the safeguard is provenance rather than refusal — whatever moved can
-- be traced to who said so. `basis` carries two of the three Value Bases and not
-- the third: עלות is what a project reads when this table says nothing about it,
-- which is not a statement anybody made.
--
-- Related, and deliberately not the same table: `annual_review_valuations` holds
-- what somebody judged a project to be worth at a year's close, keyed by year.
-- Once valuations are dated events the year-close figure is derivable from this
-- table as at 31 December, so that one is a candidate for folding in — a decision
-- about סיכום שנתי, not about this screen.
create table if not exists project_valuations (
  id           uuid   primary key default gen_random_uuid(),
  project_id   uuid   not null references projects (id) on delete cascade,
  amount_minor bigint not null check (amount_minor >= 0),
  currency     text   not null check (char_length(currency) = 3),
  basis        text   not null check (basis in ('market', 'estimate')),
  source       text   not null check (btrim(source) <> ''),
  stated_on    date   not null
);

create index if not exists project_valuations_project_idx
  on project_valuations (project_id, stated_on desc);

comment on column project_valuations.basis is
  'market — a re-appraisal, an exact figure. estimate — a sponsor''s own report of '
  'its own performance. Never averaged together, and the weaker one is never '
  'printed as the stronger.';

-- A valuation carries no rate because nothing was converted: it states what the
-- pot is worth, and the pot is denominated in one currency. The rule needs the
-- project's currency, which a column check cannot reach, so it is a trigger.
create or replace function jubot_valuation_is_in_pot_currency() returns trigger as $fn$
declare
  pot_currency text;
begin
  select currency into pot_currency from projects where id = new.project_id;

  if new.currency <> pot_currency then
    raise exception 'valuation % is stated in % against a % pot', new.id, new.currency, pot_currency
      using errcode = 'integrity_constraint_violation';
  end if;

  return null;
end;
$fn$ language plpgsql;

do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'valuation_currency_must_be_the_pot_s') then
    create constraint trigger valuation_currency_must_be_the_pot_s
      after insert or update on project_valuations
      for each row execute function jubot_valuation_is_in_pot_currency();
  end if;
end;
$do$;

-- תנאי העסקה — what the sponsor's paperwork stated. At most one row per project:
-- it is a promise read off a document, not a series of measurements. Everything
-- but `recorded_on` is nullable, because a document that states only a hold period
-- states only a hold period.
create table if not exists deal_terms (
  project_id       uuid primary key references projects (id) on delete cascade,
  target_return_bp integer,
  hold_months      integer check (hold_months > 0),
  distribution     text,
  source           text,
  recorded_on      date not null
);

comment on column deal_terms.target_return_bp is
  'The stated target return in whole basis points — 1800 is 18%. A promise, never a measurement.';

-- --------------------------------------------------------------------------
-- Where Is The Money (מיפוי) — Positions with amounts, and a Project's Total Cost.
-- Every statement below is an idempotent addition.
-- --------------------------------------------------------------------------

-- A Position now carries dated amounts. An Account with Positions has no balance
-- of its own: its balance on a date is the sum of its Positions' latest amounts on
-- or before it. The currency is the Account's, so it is not repeated here.
-- One row per Position per day: a second update on the same day replaces the first.
create table if not exists position_balances (
  position_id  uuid   not null references positions (id),
  "on"         date   not null,
  amount_minor bigint not null,
  primary key (position_id, "on")
);

-- הפקדה on a Position — how much of the day's amount was money put in, less money
-- taken out, in the Account's currency. Written by a Deposit or a Withdrawal into a
-- brokerage Account, which lands on the Positions it bought (ADR 0008). Null when
-- nothing was noted; a hand-typed amount on the same day replaces the amount and
-- keeps it, exactly as an Account's own row does.
alter table position_balances add column if not exists contribution_minor bigint;

-- Removing a Position is a lifespan, never a delete, exactly as closing an Account
-- is: its past amounts are part of the Account's past balances.
alter table positions add column if not exists closed_on date;

comment on column positions.closed_on is
  'The day the Position was removed from its Account; from that day it holds nothing. '
  'Its amounts before then stay, and still count on the dates before it.';

-- עלות כוללת — everything that went into a Project's property as one typed figure,
-- in the Project's own currency. What מיפוי shows for the Project until a Valuation
-- is stated. Not derived from the Pot's Expenses, and nothing derives it.
alter table projects add column if not exists total_cost_minor bigint
  check (total_cost_minor >= 0);

comment on column projects.total_cost_minor is
  'עלות כוללת — closing, renovation and the rest, in the Project''s currency. Null '
  'until typed.';

-- הפקדה חודשית — a pension's or a קרן השתלמות's standing monthly Contribution,
-- typed once and assumed until changed. It comes out of gross salary and never
-- appears in the מאזן, so this is the only place it is known. A change is a new row
-- from its effective date; the old row stays, so a range before the change still
-- reads the old amount. One deposit falls each month, on the day of the month the
-- Account's first row took effect; each deposit is the amount in force that day.
-- Zero stops it.
create table if not exists standing_contributions (
  account_id     uuid   not null references accounts (id),
  monthly_minor  bigint not null check (monthly_minor >= 0),
  currency       text   not null check (char_length(currency) = 3),
  effective_from date   not null,
  primary key (account_id, effective_from),
  foreign key (account_id, currency) references accounts (id, currency)
);

-- --------------------------------------------------------------------------
-- מחשבון RSU
-- --------------------------------------------------------------------------

-- What the paperwork awarded. `reference` is the ID the grant document states,
-- kept as written and left in English.
--
-- There is deliberately no qualification column: whether a lot has passed סעיף
-- 102's twenty-four months is derived from `granted_on` on every read (see
-- src/domain/rsu). A stored flag would need sweeping by something, and whatever
-- failed to run would price an early sale as though the clock had finished.
--
-- A price per share is *not* money in minor units: GP 149.4219 is a real figure
-- off a real statement and cents cannot hold it. Prices are integer
-- ten-thousandths with their own currency, the same way money is integer minor
-- units with its own — exact, and never a float.
create table if not exists rsu_grants (
  id                        uuid primary key default gen_random_uuid(),
  person_id                 text     not null references people (id),
  reference                 text     not null unique,
  granted_on                date     not null,
  total_shares              integer  not null check (total_shares > 0),
  grant_price_ten_thousandths bigint check (grant_price_ten_thousandths >= 0),
  grant_price_currency      text     check (char_length(grant_price_currency) = 3),
  grant_price_source        text     check (grant_price_source in ('stated', 'estimated')),
  grant_price_window        text,
  grant_price_samples       integer  check (grant_price_samples > 0),
  -- The figure and its currency arrive together or not at all.
  check ((grant_price_ten_thousandths is null) = (grant_price_currency is null)),
  check ((grant_price_ten_thousandths is null) = (grant_price_source is null)),
  -- An estimate states the window and the sample that produced it; a stated price
  -- was produced by no window, so it carries neither. The two must not read alike.
  check (grant_price_source is distinct from 'estimated'
         or (grant_price_window is not null and grant_price_samples is not null)),
  check (grant_price_source is distinct from 'stated'
         or (grant_price_window is null and grant_price_samples is null))
);

comment on column rsu_grants.grant_price_source is
  'stated — read off an ESOP document, a fact. estimated — averaged out of closes '
  'over a window, which is not. Every screen that shows an estimate says so.';

-- A slice of a grant becoming the household's. Recorded ahead of its date as
-- readily as after it: the position holds future vests out of itself by comparing
-- `vested_on` to the day it is read on, so nothing here needs a status.
create table if not exists rsu_vests (
  id                     uuid    primary key default gen_random_uuid(),
  grant_id               uuid    not null references rsu_grants (id) on delete cascade,
  vested_on              date    not null,
  shares                 integer not null check (shares > 0),
  price_ten_thousandths  bigint  not null check (price_ten_thousandths >= 0),
  price_currency         text    not null check (char_length(price_currency) = 3)
);

create index if not exists rsu_vests_grant_idx on rsu_vests (grant_id);

-- Shares leaving one named lot. The lot is not a detail: which one they left is
-- what decides how they are taxed. A sale larger than the lot holds is refused by
-- the domain before it reaches here, the same way an overdrawing project expense is.
create table if not exists rsu_sales (
  id                    uuid    primary key default gen_random_uuid(),
  vest_id               uuid    not null references rsu_vests (id) on delete cascade,
  sold_on               date    not null,
  shares                integer not null check (shares > 0),
  price_ten_thousandths bigint  not null check (price_ten_thousandths >= 0),
  price_currency        text    not null check (char_length(price_currency) = 3)
);

create index if not exists rsu_sales_vest_idx on rsu_sales (vest_id);

-- A vest cannot precede its grant, and a sale cannot precede its vest. Both need a
-- date from the parent row, which a column check cannot reach, so both are
-- triggers — the same shape as the snapshot line's source check.
create or replace function jubot_vest_follows_grant() returns trigger as $fn$
declare
  granted date;
begin
  select granted_on into granted from rsu_grants where id = new.grant_id;
  if new.vested_on < granted then
    raise exception 'vest % on % precedes its grant on %', new.id, new.vested_on, granted
      using errcode = 'integrity_constraint_violation';
  end if;
  return null;
end;
$fn$ language plpgsql;

create or replace function jubot_sale_follows_vest() returns trigger as $fn$
declare
  vested date;
begin
  select vested_on into vested from rsu_vests where id = new.vest_id;
  if new.sold_on < vested then
    raise exception 'sale % on % precedes the vest it sells, on %', new.id, new.sold_on, vested
      using errcode = 'integrity_constraint_violation';
  end if;
  return null;
end;
$fn$ language plpgsql;

do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'vest_must_follow_grant') then
    create constraint trigger vest_must_follow_grant
      after insert or update on rsu_vests
      for each row execute function jubot_vest_follows_grant();
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'sale_must_follow_vest') then
    create constraint trigger sale_must_follow_vest
      after insert or update on rsu_sales
      for each row execute function jubot_sale_follows_vest();
  end if;
end;
$do$;

-- --------------------------------------------------------------------------
-- חסכונות — Savings Plans and their movements (ADR 0008)
-- --------------------------------------------------------------------------

-- תוכנית חיסכון — a monthly intention with a home. Shekels only: a Deposit moves
-- money out of the עו"ש and converts nothing. A plan starts in the month it was
-- created (`start_month`, always the 1st). A Withdrawal archives a plan; deleting
-- one drops its movements and keeps the dated balances they wrote, so its money
-- stays in the fund, no longer any plan's. A plan without a monthly amount (`monthly_minor` null)
-- asks for nothing in החודש.
create table if not exists savings_plans (
  id            uuid    primary key default gen_random_uuid(),
  name          text    not null,
  monthly_minor bigint  check (monthly_minor > 0),
  currency      text    not null check (currency = 'ILS'),
  target_minor  bigint  check (target_minor > 0),
  months        integer check (months between 1 and 120),
  start_month   date    not null check (extract(day from start_month) = 1),
  created_on    date    not null,
  archived_on   date
);

-- The Accounts a plan deposits into, and which one is the default. Exactly one
-- default per plan.
create table if not exists savings_plan_accounts (
  plan_id    uuid    not null references savings_plans (id) on delete cascade,
  account_id uuid    not null references accounts (id),
  is_default boolean not null default false,
  primary key (plan_id, account_id)
);

create unique index if not exists savings_plan_accounts_one_default
  on savings_plan_accounts (plan_id) where is_default;

-- One signed, dated movement of one plan's money in one Account. Only a Deposit
-- and a Withdrawal move a balance; an assignment of פנוי, a release and an
-- opening figure only move what the plan counts. `source_*` is the עו"ש a Deposit
-- came out of, and its balance just before, so a confirmed row can say what it did.
create table if not exists savings_movements (
  id                  uuid        primary key default gen_random_uuid(),
  plan_id             uuid        not null references savings_plans (id) on delete cascade,
  kind                text        not null
                      check (kind in ('deposit', 'withdrawal', 'assignment', 'release', 'opening')),
  account_id          uuid        not null references accounts (id),
  "on"                date        not null,
  amount_minor        bigint      not null check (amount_minor <> 0),
  currency            text        not null check (char_length(currency) = 3),
  source_account_id   uuid        references accounts (id),
  source_before_minor bigint,
  created_at          timestamptz not null default now(),
  check ((kind = 'deposit') = (source_account_id is not null)),
  check ((source_account_id is null) = (source_before_minor is null))
);

create index if not exists savings_movements_plan_idx on savings_movements (plan_id);

-- Before this, every plan had a monthly amount.
alter table savings_plans alter column monthly_minor drop not null;

-- What a movement did to the dated balances: one row per balance row it added to —
-- the fund's (or each Position's) and the עו"ש's. `row_created` says whether the
-- movement wrote that day's row rather than adding to one already there, so undo
-- knows whether the row is its own to remove.
create table if not exists savings_movement_rows (
  movement_id  uuid    not null references savings_movements (id) on delete cascade,
  holder_kind  text    not null check (holder_kind in ('account', 'position')),
  holder_id    uuid    not null,
  "on"         date    not null,
  amount_minor bigint  not null,
  row_created  boolean not null,
  primary key (movement_id, holder_kind, holder_id)
);

create index if not exists savings_movement_rows_holder_idx
  on savings_movement_rows (holder_kind, holder_id, "on");

-- --------------------------------------------------------------------------
-- פרויקטים בתכנון — Planned Projects and their Funding Sources
-- --------------------------------------------------------------------------

-- פרויקט בתכנון — a Project before צור פרויקט: a name, the currency it will be run
-- in, and what it needs. A table of its own rather than a status on `projects`, so
-- מיפוי, שווי נטו, the Annual Review and every other reader of `projects` cannot
-- show a plan by mistake. `project_id` is the Project it became (Phase 43).
create table if not exists planned_projects (
  id              uuid    primary key default gen_random_uuid(),
  name            text    not null,
  currency        text    not null check (currency in ('ILS', 'USD')),
  required_minor  bigint  not null check (required_minor > 0),
  created_on      date    not null,
  project_id      uuid    references projects (id)
);

-- A Savings Plan saving for a Planned Project. Deleting the Planned Project unlinks
-- the plan, which keeps its money and becomes an ordinary one.
alter table savings_plans
  add column if not exists planned_project_id uuid references planned_projects (id) on delete set null;

-- מקור מימון — the future-tense Funding Leg: a kind, an amount in its own currency,
-- and what the kind names. No rate: what it reads in the Project's currency is
-- computed at today's שער יציג on every read.
--
-- - `savings_plan` names the plan it created; its amount is the plan's, never a
--   copy, so it is null here. Deleting the plan deletes the source.
-- - `fund_withdrawal` names a fund; its amount is the Project's Earmark there.
-- - `rsu_sale` names a מיפוי RSU line; its amount is gross, up to the line's value.
-- - `loan` names a lender; `other` may carry a note.
create table if not exists funding_sources (
  id                  uuid        primary key default gen_random_uuid(),
  planned_project_id  uuid        not null references planned_projects (id) on delete cascade,
  kind                text        not null
                      check (kind in ('savings_plan', 'fund_withdrawal', 'rsu_sale', 'loan', 'other')),
  amount_minor        bigint      check (amount_minor > 0),
  currency            text        not null check (currency in ('ILS', 'USD')),
  savings_plan_id     uuid        references savings_plans (id) on delete cascade,
  account_id          uuid        references accounts (id),
  rsu_line            text        check (rsu_line in ('qualified', 'unqualified')),
  lender              text,
  note                text,
  created_at          timestamptz not null default now(),
  check ((kind = 'savings_plan') = (savings_plan_id is not null)),
  check ((kind = 'savings_plan') = (amount_minor is null)),
  check ((kind = 'fund_withdrawal') = (account_id is not null)),
  check ((kind = 'rsu_sale') = (rsu_line is not null)),
  check ((kind = 'loan') = (lender is not null))
);

create index if not exists funding_sources_project_idx on funding_sources (planned_project_id);
create unique index if not exists funding_sources_one_per_plan on funding_sources (savings_plan_id);

-- צור פרויקט (Phase 43): a plan the Planned Project had is linked to the Project it
-- became, so a later Withdrawal of the plan becomes one more Funding Leg of it.
-- `planned_project_id` stays as the record of where the plan came from. Deleting the
-- Project unlinks the plan, which keeps its money.
alter table savings_plans
  add column if not exists project_id uuid references projects (id) on delete set null;

-- --------------------------------------------------------------------------
-- The old לוח תכנון, removed (plans/savings-and-planned-projects.md, Phase 40)
-- --------------------------------------------------------------------------

-- Scenarios, funding plans, allocations, patterns, scenario deal terms and plan
-- executions were dropped with their data when חסכונות replaced the board.
-- `funding_plan_executions` references `scenarios` without a cascade, so it goes
-- first. Every statement is a no-op once the tables are gone.
drop table if exists funding_plan_executions;
drop table if exists scenario_deal_terms;
drop table if exists scenario_patterns;
drop table if exists scenario_allocations;
drop table if exists funding_plan_sources;
drop table if exists funding_plans;
drop table if exists scenarios;

-- The snapshot-era Earmark (a named, fixed claim typed against an Account) is
-- dropped too. The guard is its shape: `declared_on` is a column only the old
-- table had, so a later `earmarks` table of a different shape is never touched by
-- re-applying this file.
do $do$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = current_schema()
                and table_name = 'earmarks' and column_name = 'declared_on') then
    drop table earmarks;
  end if;
end;
$do$;

-- --------------------------------------------------------------------------
-- סיכום שנתי
-- --------------------------------------------------------------------------

-- Where a year ended, across every feature at once.
--
-- ADR 0002: this table holds *only* what cannot be recomputed. There is no
-- הכנסות column, no הוצאות column and no חיסכון column, because all three are a
-- pure function of the ledger and a copy of them here would go stale the moment a
-- typo from that year is corrected. What is here is the state of the world on the
-- closing day — the rate, the share price, and which reading the household says
-- the year closed on — none of which anything can reconstruct afterwards.
--
-- `closing_snapshot_id` does not cascade: a reading a year was closed on is not a
-- snapshot anybody may quietly remove.
create table if not exists annual_reviews (
  year                                smallint primary key check (year between 2000 and 2100),
  note                                text,
  recorded_on                         date not null,
  closing_snapshot_id                 uuid references snapshots (id),
  closing_usd_ils_rate                numeric(18, 6) check (closing_usd_ils_rate > 0),
  closing_share_price_ten_thousandths bigint check (closing_share_price_ten_thousandths >= 0),
  closing_share_price_currency        text check (char_length(closing_share_price_currency) = 3),
  -- The figure and its currency arrive together or not at all, as everywhere else.
  constraint annual_reviews_share_price_has_currency
    check ((closing_share_price_ten_thousandths is null) = (closing_share_price_currency is null))
);

comment on column annual_reviews.closing_usd_ils_rate is
  'The rate the year closed at, quoted USD/ILS in both directions. Frozen because '
  'nothing can reconstruct it later — and never applied to a snapshot, which keeps '
  'converting at its own.';

-- What somebody judged a project to be worth at the close. A project''s *cost* is
-- recomputable from its funding legs forever, so it is not here; what a person
-- thought it was worth on 31 December is not recomputable at all, so it is.
--
-- Per ADR 0003 this never becomes the project's מיפוי value. It sits beside the
-- cost and the difference is stated; an illiquid asset is still held at cost.
create table if not exists annual_review_valuations (
  year         smallint not null references annual_reviews (year) on delete cascade,
  project_id   uuid     not null references projects (id),
  amount_minor bigint   not null check (amount_minor >= 0),
  currency     text     not null check (char_length(currency) = 3),
  primary key (year, project_id)
);

comment on table annual_review_valuations is
  'What somebody judged a project to be worth at a year''s close. Predates ADR 0005 '
  'and `project_valuations`, which records the same kind of judgement as a dated, '
  'sourced event that מיפוי reads; this one is keyed by year and read only by '
  'סיכום שנתי. Folding the two together is an open decision about that screen.';
