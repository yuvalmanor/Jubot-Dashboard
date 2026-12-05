# מיפוי keeps dated balances per Account, not whole-household restatements

The first מיפוי was a history of Snapshots: a dated restatement of every Account at once,
complete by construction, each with its own exchange rate, which had to be "taken" and then
filled in line by line. It was rigorous and the household could not use it — they opened it
to enter their figures and stopped. So מיפוי (Where Is The Money) is now a dashboard of
current balances: each Account's balance is updated on its own, whenever it is known, by
typing over it in place, and every update is kept with its date.

## Considered Options

- **Keep Snapshots, simplify the form.** Rejected: the friction was the concept, not the
  form — a balance cannot change without a "צילום" to change it in.
- **Current balances only, no history.** Rejected: "are we on course" — net worth over
  time and returns — is the reason to keep the figures at all, and a history not kept
  cannot be rebuilt.

## Consequences

Completeness is no longer guaranteed by construction. The figure for a date is each
Account's latest balance on or before it, so an Account nobody updated reads its old value;
each line shows how long ago it was updated, and one past 90 days is greyed.

Conversion moves off the snapshot: dollar figures read at Bank of Israel's שער יציג,
fetched daily, and a figure is always converted at the rate of the date being read — never
the date it was typed — so a dollar balance left alone still shows the dollar moving.

The two RSU lines are typed by nobody, so "latest balance on or before the date" has
nothing to read for them; how the RSU page supplies a past date's figures (the old model
held the share price on each snapshot) is open, and belongs to the RSU work.
*Decided 2026-12-05:* for the history (שווי נטו, the Annual Review, the reconciliation) a
past date reads RSU as the shares the RSU page's position held on that date at the latest
vest or sale price recorded on or before it, so today's RSU lines do not arrive as a jump.
מיפוי's own page still shows RSU for today only.

Returns need Contributions — a standing monthly amount for pension and קרן השתלמות, the
RSU page's vests and sales, and an optional note beside other updates — because a balance
alone cannot separate money put in from growth.

שווי נטו, the Annual Review and the מאזן reconciliation read Snapshots today and must be
re-pointed at the dated balances.
