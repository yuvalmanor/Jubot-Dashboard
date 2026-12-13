# Movements the household marks write the same dated balances a hand update would

*Amends [ADR 0007](0007-where-is-the-money-keeps-dated-balances-per-account.md).*

ADR 0007 made מיפוי a dashboard of balances typed by hand, each kept with its date. That
left no way to record the commonest thing the household does with its money: every month
it moves part of Yuval's עו"ש into money-market funds and index funds. Recording one
transfer meant typing two balances on מיפוי — three or four for a brokerage deposit, one
per index fund — and remembering the עו"ש too, and the Contribution beside them was only a
note that moved nothing.

So balances are still typed by hand, **except for the movements the household marks**: a
Deposit in החודש on חסכונות, a Withdrawal, and צור פרויקט (which lowers each fund it draws from). A marked
movement writes the same dated rows a hand update writes — `account_balances`, or
`position_balances` for an Account updated through its Positions — with the Contribution
set. History, returns and one-row-per-Account-per-day need no special case.

## The rules

- **Paired Contributions.** A Deposit of X raises the fund by X with +X noted, and lowers
  the עו"ש by X with −X noted. The household total does not move, and the whole's return
  does not read a transfer as a loss. A Contribution is therefore "money put in, less money
  taken out" and may be negative; `recordBalance` accepts one.
- **One row per day still holds.** A movement on a day that already has a row — the עו"ש
  typed minutes earlier, a second plan into the same fund — adds to that row's amount and
  Contribution instead of writing a second one. Undo subtracts the same.
- **A later typed balance is the truth.** Undoing a movement after a later row exists for
  that Account (or Position) removes only the Contribution from the movement's row.
- **Only this month's movements are undone.** Last month's figures are corrected by hand,
  so returns already read do not shift.
- **A Position carries a Contribution too.** A brokerage Deposit lands on the Positions it
  bought, so `position_balances` has a `contribution_minor` column, and returns count it
  over the dates compared — a sum of Positions is dated by its oldest part, so the stated
  dates would miss a Deposit into some Positions but not others.
- **The עו"ש comes first.** A Deposit is refused until the עו"ש has a balance dated this
  month, so the transfer is always recorded against a balance the household has seen. It
  is refused too when it would take the עו"ש below nought: money moved between the
  household's own Accounts cannot leave more than was there.
- **Never an Entry.** A marked movement writes no `entries`. Money moved into savings is
  not spending, and the מאזן's Saving stays `הכנסות − הוצאות`.

## Considered Options

- **A separate transfers table, read beside the balances.** Rejected: every reader of the
  history — restatement, returns, שווי נטו, the Annual Review — would need to merge two
  sources, and a transfer and a hand update on the same day would have to be reconciled
  on every read.
- **Keep typing by hand, and only record the plan's progress.** Rejected: the household
  would still type every balance twice, and the plan's progress and מיפוי could disagree.

## Consequences

The two rules ADR 0007 and CONTEXT.md stated — "every balance is typed by hand" and "there
is no transfer concept" — now each have one stated exception. A row written by a Deposit is
indistinguishable from a hand-typed one, by design; what tells them apart is the
`savings_movement_rows` record of which rows a movement touched, which is also what lets
undo remove a row the movement created and leave one it only added to.
