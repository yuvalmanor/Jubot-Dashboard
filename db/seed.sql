-- One real figure to prove the pipe end to end: CGM 1's dollar Funding Leg.
-- $69,000 of Apple RSU, stored as 6,900,000 cents.

insert into money_settings (key, label_he, amount_minor, currency)
values ('cgm1_usd_funding_leg', 'רגל מימון דולרית — CGM 1', 6900000, 'USD')
on conflict (key) do update
  set label_he     = excluded.label_he,
      amount_minor = excluded.amount_minor,
      currency     = excluded.currency,
      updated_at   = now();

-- A placeholder rate for an empty database only. Real rates are Bank of Israel's
-- שער יציג, fetched when מיפוי is read; this file runs on every schema change, so
-- it must never plant a figure under a date that already has, or will get, a real one.
insert into fx_rates (base, quote, rate, as_of)
select 'USD', 'ILS', 3.650000, current_date
 where not exists (select 1 from fx_rates where base = 'USD' and quote = 'ILS');

-- The two People. `email` is the link from a Google sign-in to a Person, so on a
-- deployed instance these must be the two real addresses — the same two that are
-- in JUBOT_ALLOWED_EMAILS. The placeholders below match .env.example, and are what
-- an empty database starts with (see README for how to put the real ones on).
--
-- `email` is deliberately **not** in the update. This file is what `npm run db:apply`
-- runs to apply a schema change, so an upsert that reset the address would sign both
-- People out of their own ledger every time the schema moved — the row would survive
-- and stop matching the account that owns it. It did exactly that once. A configured
-- address is a fact about the deployment; nothing that ships a table may overwrite it.
insert into people (id, display_name, email)
values ('yuval', 'יובל', 'yuval@example.com'),
       ('eden',  'עדן',  'eden@example.com')
on conflict (id) do update
  set display_name = excluded.display_name;

-- No categories are seeded. Every Personal Category is named by the Person who
-- owns it, and creating one always creates or joins a Household Category.
