"use client";

import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState, useTransition } from "react";

import { Sheet, SheetButton } from "@/components/sheet";
import { toast } from "@/components/toast";
import { format, fromMajorUnits, parseMoneyInput } from "@/domain/money/money";

import {
  type PlanActionResult,
  createPlanAction,
  deletePlanAction,
  extendPlanAction,
  updatePlanAction,
  withdrawPlanAction,
} from "./actions";

/**
 * The plan dialogs of חסכונות: a new plan, editing one, its משיכה, and deleting it.
 * Everything here arrives as plain strings from the page; every write is a server
 * action that answers, so a refusal shows inside the dialog and nothing typed is
 * lost.
 */

// --- what the page hands over ----------------------------------------------------------

export interface FundOption {
  readonly id: string;
  readonly name: string;
  /** Updated through Positions: a plan's only Account, and never paid out of by a משיכה. */
  readonly brokerage: boolean;
}

export interface HistoryLine {
  readonly id: string;
  readonly date: string;
  readonly kind: string;
  readonly account: string;
  readonly amount: string;
}

export interface PlanView {
  readonly id: string;
  readonly name: string;
  /**
   * The project it saves for, and where its tag leads: a Planned Project, whose plan
   * has no משיכה of its own, or the Project צור פרויקט made of it.
   */
  readonly project: { readonly id: string; readonly name: string; readonly href: string } | null;
  /** The Project its משיכה pays into, as one more Funding Leg, with today's rate offered. */
  readonly paysInto: { readonly name: string; readonly currency: "ILS" | "USD"; readonly rate: string } | null;
  /** Plain decimals, empty when not set. */
  readonly monthly: string;
  readonly target: string;
  readonly months: string;
  readonly accountIds: readonly string[];
  readonly defaultAccountId: string;
  readonly status: "active" | "completed" | "ended_short" | "archived";
  /** What the plan holds in each fund: the משיכה prefill, and what an edit may not drop. */
  readonly holdings: readonly { readonly accountId: string; readonly amount: string }[];
  readonly saved: string;
  readonly history: readonly HistoryLine[];
  readonly archivedOn: string | null;
}

// --- small pieces ---------------------------------------------------------------------

const ILS = "ILS" as const;

/**
 * A typed figure, or null when the field is empty or does not read as one yet. The
 * hints read fields as they are typed, so a half-typed "12,5x" is simply not a figure;
 * the server says what is wrong with it when the form is sent.
 */
function readAmount(text: string) {
  try {
    return parseMoneyInput(text, ILS);
  } catch {
    return null;
  }
}

function shekels(decimal: string): string {
  const amount = readAmount(decimal);
  return amount === null ? "" : format(amount, { withMinorUnits: false });
}

/** A typed figure as a number of shekels, or null when the field is empty or not a figure. */
function figure(text: string): number | null {
  const amount = readAmount(text);
  return amount === null ? null : amount.minorUnits / 100;
}

function wholeShekels(value: number): string {
  return format(fromMajorUnits(Math.round(value), ILS), { withMinorUnits: false });
}

const FIELD =
  "h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm text-stone-900 transition-[border-color,box-shadow] placeholder:text-stone-400 hover:border-stone-300 focus:border-stone-400 focus:ring-4 focus:ring-stone-900/5 focus:outline-none";

function Label({ htmlFor, children, hint }: { htmlFor?: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-stone-700">
        {children}
      </label>
      {hint === undefined ? null : <span className="hidden text-xs text-stone-400 sm:inline">{hint}</span>}
    </div>
  );
}

function MoneyInput({
  id,
  name,
  value,
  onChange,
  placeholder,
  label,
}: {
  id?: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
}) {
  return (
    <div className="relative">
      <input
        id={id}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        placeholder={placeholder}
        aria-label={label}
        className={`${FIELD} tabular pl-8 text-left`}
      />
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-stone-400">₪</span>
    </div>
  );
}

function Select({
  value,
  onChange,
  options,
  label,
  name,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly FundOption[];
  label: string;
  name?: string;
}) {
  return (
    <div className="relative">
      <select
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className={`${FIELD} appearance-none pl-9`}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      <svg viewBox="0 0 20 20" className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-stone-400" aria-hidden="true">
        <path d="M6 8l4 4 4-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function ErrorLine({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800" role="alert">
      <bdi>{message}</bdi>
    </p>
  );
}

function RemoveButton({ onClick, label, disabled, title }: { onClick: () => void; label: string; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
        <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
      </svg>
    </button>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900"
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
        <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
      </svg>
      {children}
    </button>
  );
}

/**
 * Run a write; on success close and toast, on refusal keep the dialog open with the
 * reason. A second press while one is on its way does nothing, so a double click
 * never creates a plan twice. On success the page's own notice, left in the address
 * by an earlier form, is cleared, so the toast is the only thing that speaks.
 */
function useWrite(onDone: () => void) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const router = useRouter();
  const pathname = usePathname();
  const run = (write: () => Promise<PlanActionResult>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    start(async () => {
      try {
        const result = await write();
        if (result.ok) {
          onDone();
          toast(result.message);
          if (window.location.search.length > 0) router.replace(pathname as Route, { scroll: false });
        } else {
          setError(result.message);
        }
      } finally {
        busy.current = false;
      }
    });
  };
  /** Forget a refusal, so a dialog closed after one opens clean. */
  const clear = () => setError(null);
  return { pending, error, run, clear };
}

// --- the plan's numbers: shared by a new plan and an edit ---------------------------------

interface Numbers {
  target: string;
  monthly: string;
  months: string;
}

function NumberFields({
  numbers,
  setNumbers,
  saved,
}: {
  numbers: Numbers;
  setNumbers: (numbers: Numbers) => void;
  /** What the plan already holds, in shekels, for the hint under the fields. */
  saved: number;
}) {
  const ids = useId();
  const target = figure(numbers.target);
  const monthly = figure(numbers.monthly);
  const months = Number(numbers.months.trim());
  const left = target === null ? null : Math.max(0, target - saved);
  const suggestion =
    left !== null && left > 0 && monthly === null && Number.isInteger(months) && months > 0 ? Math.ceil(left / months) : null;

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_6rem]">
        <div>
          <Label htmlFor={`${ids}-target`}>יעד</Label>
          <MoneyInput id={`${ids}-target`} name="target" value={numbers.target} onChange={(target) => setNumbers({ ...numbers, target })} placeholder="ללא" />
        </div>
        <div>
          <Label htmlFor={`${ids}-monthly`}>סכום חודשי</Label>
          <MoneyInput id={`${ids}-monthly`} name="monthly" value={numbers.monthly} onChange={(monthly) => setNumbers({ ...numbers, monthly })} placeholder="ללא" />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <Label htmlFor={`${ids}-months`}>חודשים</Label>
          <input
            id={`${ids}-months`}
            name="months"
            value={numbers.months}
            onChange={(event) => setNumbers({ ...numbers, months: event.target.value })}
            inputMode="numeric"
            dir="ltr"
            placeholder="ללא"
            className={`${FIELD} tabular text-left`}
          />
        </div>
      </div>
      {suggestion !== null ? (
        <p className="mt-2 text-xs text-stone-500">
          כדי להגיע ליעד: <bdi className="tabular font-medium text-stone-700">{wholeShekels(suggestion)}</bdi> לחודש{" "}
          <button
            type="button"
            onClick={() => setNumbers({ ...numbers, monthly: String(suggestion) })}
            className="mr-1 rounded-md px-1.5 py-0.5 font-medium text-stone-900 underline decoration-stone-300 underline-offset-2 hover:decoration-stone-900"
          >
            להשתמש בזה
          </button>
        </p>
      ) : left !== null && left === 0 && target !== null ? (
        <p className="mt-2 text-xs font-medium text-emerald-700">היעד כבר הושג. התוכנית תסומן הושלם.</p>
      ) : left !== null && target !== null && saved > 0 ? (
        <p className="mt-2 text-xs text-stone-500">
          נשאר לחסוך <bdi className="tabular font-medium text-stone-700">{wholeShekels(left)}</bdi>
        </p>
      ) : null}
    </div>
  );
}

// --- a new plan ---------------------------------------------------------------------------

interface OpeningRow {
  key: number;
  amount: string;
  accountId: string;
}

export function NewPlanButton({ funds, thisMonth }: { funds: readonly FundOption[]; thisMonth: string }) {
  const [open, setOpen] = useState(false);
  const write = useWrite(() => setOpen(false));
  const close = () => {
    write.clear();
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={funds.length === 0}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:bg-stone-300"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
          <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </svg>
        תוכנית חדשה
      </button>
      <Sheet
        open={open}
        onClose={close}
        title="תוכנית חדשה"
        subtitle="על מה חוסכים, וכמה כבר יש בצד"
        footer={<NewPlanFooter onCancel={close} pending={write.pending} />}
      >
        <NewPlanForm funds={funds} thisMonth={thisMonth} write={write} />
      </Sheet>
    </>
  );
}

const NEW_PLAN_FORM = "new-plan-form";

function NewPlanFooter({ onCancel, pending }: { onCancel: () => void; pending: boolean }) {
  return (
    <div className="flex w-full justify-end gap-2">
      <SheetButton onClick={onCancel}>ביטול</SheetButton>
      <SheetButton kind="primary" type="submit" form={NEW_PLAN_FORM} disabled={pending}>
        {pending ? "יוצר…" : "יצירת תוכנית"}
      </SheetButton>
    </div>
  );
}

function NewPlanForm({
  funds,
  thisMonth,
  write,
}: {
  funds: readonly FundOption[];
  thisMonth: string;
  write: ReturnType<typeof useWrite>;
}) {
  const ids = useId();
  const [name, setName] = useState("");
  const [numbers, setNumbers] = useState<Numbers>({ target: "", monthly: "", months: "" });
  const [startMonth, setStartMonth] = useState("");
  const [openings, setOpenings] = useState<OpeningRow[]>([]);
  // Until one is picked, the Deposits go where the money already saved sits.
  const [pickedDepositFund, setDepositAccountId] = useState<string | null>(null);
  const { pending, error, run } = write;

  // A fund that already holds money for a plan may be one of several; an Account
  // updated through Positions is a plan's only Account, so it is offered only while
  // there is a single row — what was already invested there.
  const fundsOnly = funds.filter((fund) => !fund.brokerage);
  const savedIn = openings.length <= 1 ? funds : fundsOnly;
  const saved = openings.reduce((total, row) => total + (figure(row.amount) ?? 0), 0);
  const typedOpenings = openings.filter((row) => figure(row.amount) !== null);
  // Where the Deposits go is asked only when there will be Deposits: a monthly
  // amount, or nothing saved yet. A plan already whole needs no such answer.
  const asksDepositFund = figure(numbers.monthly) !== null || typedOpenings.length === 0;
  const hasTarget = figure(numbers.target) !== null;

  const depositAccountId = pickedDepositFund ?? openings[0]?.accountId ?? fundsOnly[0]?.id ?? funds[0]?.id ?? "";

  const usedFunds = new Set(openings.map((row) => row.accountId));
  const inBrokerage = openings.some((row) => funds.find((fund) => fund.id === row.accountId)?.brokerage === true);
  const nextFund = inBrokerage ? undefined : fundsOnly.find((fund) => !usedFunds.has(fund.id));

  return (
    <form
      id={NEW_PLAN_FORM}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        run(() => createPlanAction(form));
      }}
      className="space-y-5"
    >
      <div>
        <Label htmlFor={`${ids}-name`}>שם התוכנית</Label>
        <input
          id={`${ids}-name`}
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={60}
          autoFocus
          placeholder="לדוגמה: קרן חירום, רכב, חופשה"
          className={FIELD}
        />
      </div>

      <NumberFields numbers={numbers} setNumbers={setNumbers} saved={saved} />

      <section aria-labelledby={`${ids}-saved`}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 id={`${ids}-saved`} className="text-[13px] font-medium text-stone-700">
            כבר נחסך
          </h3>
          {openings.length > 0 ? (
            <span className="tabular text-xs text-stone-500">
              סה״כ <bdi className="font-medium text-stone-700">{wholeShekels(saved)}</bdi>
            </span>
          ) : null}
        </div>
        {openings.length === 0 ? (
          <p className="mt-1 text-xs text-stone-500">כסף שכבר יושב בקרן ושייך לתוכנית הזו.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {openings.map((row, index) => (
              <li key={row.key} className="flex items-center gap-2">
                <div className="w-36 shrink-0 sm:w-40">
                  <MoneyInput
                    name="openingAmount"
                    value={row.amount}
                    onChange={(amount) => setOpenings(openings.map((other) => (other.key === row.key ? { ...other, amount } : other)))}
                    label={`סכום שכבר נחסך ${index + 1}`}
                    placeholder="0"
                  />
                </div>
                <span className="shrink-0 text-sm text-stone-400">ב־</span>
                <div className="min-w-0 flex-1">
                  <Select
                    name="openingAccount"
                    value={row.accountId}
                    onChange={(accountId) => setOpenings(openings.map((other) => (other.key === row.key ? { ...other, accountId } : other)))}
                    options={savedIn.filter((fund) => fund.id === row.accountId || !usedFunds.has(fund.id))}
                    label={`הקרן שבה נמצא סכום ${index + 1}`}
                  />
                </div>
                <RemoveButton onClick={() => setOpenings(openings.filter((other) => other.key !== row.key))} label={`הסרת סכום ${index + 1}`} />
              </li>
            ))}
          </ul>
        )}
        {nextFund === undefined ? null : (
          <div className="mt-1.5 -mr-2">
            <AddButton onClick={() => setOpenings([...openings, { key: Date.now(), amount: "", accountId: nextFund.id }])}>
              {openings.length === 0 ? "הוספת סכום שכבר נחסך" : "סכום בקרן נוספת"}
            </AddButton>
          </div>
        )}
      </section>

      {asksDepositFund ? (
        <div>
          <Label hint="הקרן שאליה נכנסות ההפקדות מהחודש">הפקדות חדשות נכנסות ל־</Label>
          <Select name="depositAccountId" value={depositAccountId} onChange={setDepositAccountId} options={funds} label="הקרן להפקדות" />
        </div>
      ) : null}

      {hasTarget ? null : (
        <div>
          <Label htmlFor={`${ids}-start`} hint="לתוכנית בלי יעד שהתחילה לפני כן">
            התחילה בחודש
          </Label>
          <input
            id={`${ids}-start`}
            name="startMonth"
            type="month"
            value={startMonth}
            max={thisMonth}
            onChange={(event) => setStartMonth(event.target.value)}
            className={`${FIELD} tabular`}
          />
        </div>
      )}

      <ErrorLine message={error} />
      {pending ? <p className="sr-only" role="status">שומר…</p> : null}
    </form>
  );
}

// --- one plan: edit, משיכה, delete -----------------------------------------------------------

type PlanSheet = "edit" | "withdraw" | "delete" | null;

/** The buttons under a plan's card, and the dialogs they open. */
export function PlanActions({ plan, funds }: { plan: PlanView; funds: readonly FundOption[] }) {
  const [sheet, setSheet] = useState<PlanSheet>(null);
  const close = () => setSheet(null);
  const archived = plan.status === "archived";
  // A plan saving for a Planned Project is spent through the Project, never on its own;
  // once the Project exists, its משיכה pays into it.
  const withdrawable = !archived && (plan.project === null || plan.paysInto !== null);
  return (
    <>
      <div className="flex gap-1">
        {archived ? (
          <CardButton onClick={() => setSheet("edit")}>פרטים</CardButton>
        ) : (
          <>
            <CardButton onClick={() => setSheet("edit")}>עריכה</CardButton>
            {withdrawable ? <CardButton onClick={() => setSheet("withdraw")}>משיכה</CardButton> : null}
          </>
        )}
      </div>
      {archived ? (
        <ArchivedSheet plan={plan} open={sheet === "edit"} onClose={close} onDelete={() => setSheet("delete")} />
      ) : (
        <EditSheet plan={plan} funds={funds} open={sheet === "edit"} onClose={close} onDelete={() => setSheet("delete")} />
      )}
      {withdrawable ? <WithdrawSheet plan={plan} funds={funds} open={sheet === "withdraw"} onClose={close} /> : null}
      <DeleteSheet plan={plan} open={sheet === "delete"} onClose={close} onBack={() => setSheet("edit")} />
    </>
  );
}

function CardButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg px-2.5 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-900/5 hover:text-stone-900"
    >
      {children}
    </button>
  );
}

const EDIT_FORM = "edit-plan-form";

function EditSheet({
  plan,
  funds,
  open,
  onClose,
  onDelete,
}: {
  plan: PlanView;
  funds: readonly FundOption[];
  open: boolean;
  onClose: () => void;
  onDelete: () => void;
}) {
  const { pending, error, run, clear } = useWrite(onClose);
  const close = () => {
    clear();
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={close}
      title={<bdi>{plan.name}</bdi>}
      subtitle="עריכת התוכנית"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <SheetButton
            kind="quiet-danger"
            onClick={() => {
              clear();
              onDelete();
            }}
            className="-mr-2"
          >
            מחיקה
          </SheetButton>
          <div className="flex gap-2">
            <SheetButton onClick={close}>ביטול</SheetButton>
            <SheetButton kind="primary" type="submit" form={EDIT_FORM} disabled={pending}>
              {pending ? "שומר…" : "שמירה"}
            </SheetButton>
          </div>
        </div>
      }
    >
      <EditForm plan={plan} funds={funds} run={run} pending={pending} error={error} />
    </Sheet>
  );
}

function EditForm({
  plan,
  funds,
  run,
  pending,
  error,
}: {
  plan: PlanView;
  funds: readonly FundOption[];
  run: (write: () => Promise<PlanActionResult>) => void;
  pending: boolean;
  error: string | null;
}) {
  const ids = useId();
  const [name, setName] = useState(plan.name);
  const [numbers, setNumbers] = useState<Numbers>({ target: plan.target, monthly: plan.monthly, months: plan.months });
  const [accountIds, setAccountIds] = useState<readonly string[]>(plan.accountIds);
  const [defaultAccountId, setDefaultAccountId] = useState(plan.defaultAccountId);
  const [extra, setExtra] = useState("3");

  const byId = useMemo(() => new Map(funds.map((fund) => [fund.id, fund])), [funds]);
  const held = new Map(plan.holdings.map((holding) => [holding.accountId, holding.amount]));
  const brokeragePlan = accountIds.some((id) => byId.get(id)?.brokerage === true);
  const addable = brokeragePlan ? [] : funds.filter((fund) => !fund.brokerage && !accountIds.includes(fund.id));
  const saved = figure(plan.saved) ?? 0;

  return (
    <form
      id={EDIT_FORM}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        run(() => updatePlanAction(plan.id, form));
      }}
      className="space-y-5"
    >
      {plan.status === "ended_short" ? (
        <div className="rounded-xl bg-amber-50 p-3.5">
          <p className="text-sm font-medium text-amber-900">התקופה הסתיימה לפני שהיעד הושג</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-amber-900">
            <span>להאריך ב־</span>
            <input
              value={extra}
              onChange={(event) => setExtra(event.target.value)}
              inputMode="numeric"
              dir="ltr"
              aria-label="חודשים נוספים"
              className="tabular h-9 w-14 rounded-lg border border-amber-200 bg-white px-2 text-center text-sm"
            />
            <span>חודשים, מהחודש</span>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => extendPlanAction(plan.id, Number(extra.trim())))}
              className="mr-auto h-9 rounded-lg bg-amber-900 px-3 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50"
            >
              הארכה
            </button>
          </div>
        </div>
      ) : null}

      <div>
        <Label htmlFor={`${ids}-name`}>שם התוכנית</Label>
        <input id={`${ids}-name`} name="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} className={FIELD} />
      </div>

      <NumberFields numbers={numbers} setNumbers={setNumbers} saved={saved} />

      <section aria-labelledby={`${ids}-funds`}>
        <h3 id={`${ids}-funds`} className="text-[13px] font-medium text-stone-700">
          קרנות
        </h3>
        <p className="mt-0.5 text-xs text-stone-500">ההפקדות נכנסות לקרן המסומנת. קרן שהתוכנית מחזיקה בה כסף לא ניתן להסיר.</p>
        <ul className="mt-2 divide-y divide-stone-900/5 rounded-xl ring-1 ring-stone-900/10">
          {accountIds.map((id) => {
            const amount = held.get(id);
            const isDefault = id === defaultAccountId;
            return (
              <li key={id} className="flex items-center gap-3 px-3 py-2">
                <input type="hidden" name="accountIds" value={id} />
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                  <input
                    type="radio"
                    name="defaultAccountId"
                    value={id}
                    checked={isDefault}
                    onChange={() => setDefaultAccountId(id)}
                    aria-label={`הפקדות ל${byId.get(id)?.name ?? "קרן"}`}
                    className="h-4 w-4 accent-stone-900"
                  />
                  <span className="min-w-0 truncate text-sm text-stone-900">
                    <bdi>{byId.get(id)?.name ?? "—"}</bdi>
                  </span>
                  {isDefault ? <span className="shrink-0 rounded-full bg-stone-100 px-2 py-px text-[11px] font-medium text-stone-600">הפקדות</span> : null}
                </label>
                {amount === undefined ? null : (
                  <bdi className="tabular shrink-0 text-xs text-stone-500">{shekels(amount)}</bdi>
                )}
                <RemoveButton
                  onClick={() => {
                    const rest = accountIds.filter((other) => other !== id);
                    setAccountIds(rest);
                    if (isDefault && rest[0] !== undefined) setDefaultAccountId(rest[0]);
                  }}
                  disabled={amount !== undefined || accountIds.length === 1}
                  label={`הסרת ${byId.get(id)?.name ?? "הקרן"}`}
                  title={amount !== undefined ? "התוכנית מחזיקה כסף בקרן הזו" : undefined}
                />
              </li>
            );
          })}
        </ul>
        {addable.length === 0 ? null : (
          <div className="mt-2 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <select
                value=""
                onChange={(event) => {
                  if (event.target.value.length > 0) setAccountIds([...accountIds, event.target.value]);
                }}
                aria-label="הוספת קרן"
                className={`${FIELD} appearance-none text-stone-500`}
              >
                <option value="">+ הוספת קרן…</option>
                {addable.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </section>

      <History lines={plan.history} />
      <ErrorLine message={error} />
    </form>
  );
}

function History({ lines }: { lines: readonly HistoryLine[] }) {
  if (lines.length === 0) return null;
  return (
    <details className="group rounded-xl ring-1 ring-stone-900/10">
      <summary className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-[13px] font-medium text-stone-700">
        היסטוריה · {lines.length}
        <svg viewBox="0 0 20 20" className="h-4 w-4 text-stone-400 transition-transform group-open:rotate-180" aria-hidden="true">
          <path d="M6 8l4 4 4-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-stone-900/5 border-t border-stone-900/5">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="tabular py-2 pr-3 text-xs text-stone-500">{line.date}</td>
              <td className="py-2 text-stone-800">{line.kind}</td>
              <td className="py-2 text-xs text-stone-500">
                <bdi>{line.account}</bdi>
              </td>
              <td className="tabular py-2 pl-3 text-left font-medium text-stone-900">
                <bdi>{line.amount}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function ArchivedSheet({ plan, open, onClose, onDelete }: { plan: PlanView; open: boolean; onClose: () => void; onDelete: () => void }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={<bdi>{plan.name}</bdi>}
      subtitle={plan.archivedOn === null ? undefined : `נמשכה ב־${plan.archivedOn}`}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <SheetButton kind="quiet-danger" onClick={onDelete} className="-mr-2">
            מחיקה
          </SheetButton>
          <SheetButton onClick={onClose}>סגירה</SheetButton>
        </div>
      }
    >
      {plan.history.length === 0 ? <p className="text-sm text-stone-500">אין תנועות.</p> : <History lines={plan.history} />}
    </Sheet>
  );
}

// --- משיכה ---------------------------------------------------------------------------------

const WITHDRAW_FORM = "withdraw-plan-form";

function WithdrawSheet({ plan, funds, open, onClose }: { plan: PlanView; funds: readonly FundOption[]; open: boolean; onClose: () => void }) {
  const { pending, error, run, clear } = useWrite(onClose);
  const close = () => {
    clear();
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={close}
      title={
        <>
          משיכה מ<bdi>{plan.name}</bdi>
        </>
      }
      subtitle={
        plan.paysInto === null ? (
          "כמה יוצא מכל קרן. מה שנשאר חוזר לפנוי, והתוכנית עוברת לארכיון."
        ) : (
          <>
            נכנס ל<bdi>{plan.paysInto.name}</bdi> כרגל מימון. מה שנשאר חוזר לפנוי.
          </>
        )
      }
      footer={
        <div className="flex w-full justify-end gap-2">
          <SheetButton onClick={close}>ביטול</SheetButton>
          <SheetButton kind="primary" type="submit" form={WITHDRAW_FORM} disabled={pending}>
            {pending ? "מושך…" : "משיכה"}
          </SheetButton>
        </div>
      }
    >
      <WithdrawForm plan={plan} funds={funds} run={run} error={error} />
    </Sheet>
  );
}

function WithdrawForm({
  plan,
  funds,
  run,
  error,
}: {
  plan: PlanView;
  funds: readonly FundOption[];
  run: (write: () => Promise<PlanActionResult>) => void;
  error: string | null;
}) {
  const byId = new Map(funds.map((fund) => [fund.id, fund]));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(plan.holdings.map((holding) => [holding.accountId, holding.amount])),
  );
  const payable = plan.holdings.filter((holding) => byId.get(holding.accountId)?.brokerage !== true);
  const out = payable.reduce((total, holding) => total + (figure(amounts[holding.accountId] ?? "") ?? 0), 0);
  const held = plan.holdings.reduce((total, holding) => total + (figure(holding.amount) ?? 0), 0);
  const back = Math.max(0, held - out);

  return (
    <form
      id={WITHDRAW_FORM}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        run(() => withdrawPlanAction(plan.id, form));
      }}
    >
      {plan.holdings.length === 0 ? (
        <p className="text-sm text-stone-500">אין כסף בתוכנית. משיכה רק תעביר אותה לארכיון.</p>
      ) : (
        <ul className="divide-y divide-stone-900/5 rounded-xl ring-1 ring-stone-900/10">
          {plan.holdings.map((holding) => {
            const fund = byId.get(holding.accountId);
            return (
              <li key={holding.accountId} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-stone-900">
                    <bdi>{fund?.name ?? "—"}</bdi>
                  </p>
                  <p className="text-xs text-stone-500">
                    שייך לתוכנית <bdi className="tabular">{shekels(holding.amount)}</bdi>
                  </p>
                </div>
                {fund?.brokerage === true ? (
                  <span className="text-xs text-stone-500">נשאר בחשבון · מכירה מקלידים במיפוי</span>
                ) : (
                  <div className="w-36 shrink-0">
                    <MoneyInput
                      name={`withdraw:${holding.accountId}`}
                      value={amounts[holding.accountId] ?? ""}
                      onChange={(value) => setAmounts({ ...amounts, [holding.accountId]: value })}
                      label={`משיכה מ${fund?.name ?? "הקרן"}`}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {plan.paysInto !== null && plan.paysInto.currency !== ILS ? (
        <div className="mt-4">
          <Label htmlFor="withdraw-rate" hint="שער יציג היום">
            שער ההמרה לדולר
          </Label>
          <input id="withdraw-rate" name="rate" inputMode="decimal" defaultValue={plan.paysInto.rate} className={`${FIELD} tabular`} dir="ltr" />
        </div>
      ) : null}
      {plan.holdings.length === 0 ? null : (
        <dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-sunken p-3.5">
          <div>
            <dt className="text-xs text-stone-500">יוצא מהקרנות</dt>
            <dd className="tabular mt-0.5 text-lg font-semibold text-stone-900">
              <bdi>{wholeShekels(out)}</bdi>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-stone-500">חוזר לפנוי</dt>
            <dd className="tabular mt-0.5 text-lg font-semibold text-stone-900">
              <bdi>{wholeShekels(back)}</bdi>
            </dd>
          </div>
        </dl>
      )}
      <ErrorLine message={error} />
    </form>
  );
}

// --- delete --------------------------------------------------------------------------------

function DeleteSheet({ plan, open, onClose, onBack }: { plan: PlanView; open: boolean; onClose: () => void; onBack: () => void }) {
  const { pending, error, run, clear } = useWrite(onClose);
  const holds = (figure(plan.saved) ?? 0) > 0 && plan.status !== "archived";
  return (
    <Sheet
      open={open}
      onClose={() => {
        clear();
        onClose();
      }}
      title={
        <>
          למחוק את <bdi>{plan.name}</bdi>?
        </>
      }
      footer={
        <div className="flex w-full justify-end gap-2">
          <SheetButton
            onClick={() => {
              clear();
              onBack();
            }}
          >
            חזרה
          </SheetButton>
          <SheetButton kind="danger" disabled={pending} onClick={() => run(() => deletePlanAction(plan.id))}>
            {pending ? "מוחק…" : "מחיקת התוכנית"}
          </SheetButton>
        </div>
      }
    >
      <div className="space-y-2 text-sm text-stone-700">
        <p>התוכנית וכל ההיסטוריה שלה יימחקו. אי אפשר לבטל את זה.</p>
        {holds ? (
          <p>
            הכסף עצמו לא זז: <bdi className="tabular font-medium text-stone-900">{shekels(plan.saved)}</bdi> שהתוכנית מחזיקה נשארים
            בקרנות, ופשוט לא שייכים יותר לאף תוכנית.
          </p>
        ) : (
          <p>יתרות הקרנות במיפוי לא משתנות.</p>
        )}
      </div>
      <ErrorLine message={error} />
    </Sheet>
  );
}
