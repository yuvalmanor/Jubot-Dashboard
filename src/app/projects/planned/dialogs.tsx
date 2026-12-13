"use client";

import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";

import { Sheet, SheetButton } from "@/components/sheet";
import { toast } from "@/components/toast";

import {
  type PlannedActionResult,
  createPlannedProjectAction,
  deletePlannedProjectAction,
  removeSourceAction,
  saveSourceAction,
  updatePlannedProjectAction,
} from "./actions";

/**
 * The dialogs of פרויקטים בתכנון: a new Planned Project, editing or deleting one,
 * and adding, editing or removing a Funding Source. Everything arrives as plain
 * strings; every write answers, so a refusal shows in the dialog.
 */

// --- what the page hands over ----------------------------------------------------------

export type Kind = "savings_plan" | "fund_withdrawal" | "rsu_sale" | "loan" | "other";
type Currency = "ILS" | "USD";

export interface FundOption {
  readonly id: string;
  readonly name: string;
  /** "פנוי 95,000 ₪", as it stands. */
  readonly free: string;
}

export interface RsuOption {
  readonly line: "qualified" | "unqualified";
  readonly name: string;
  /** "$80,000", or null without a share price. */
  readonly value: string | null;
  /** "25%". */
  readonly tax: string;
}

export interface ProjectView {
  readonly id: string;
  readonly name: string;
  readonly currency: Currency;
  /** Plain decimal. */
  readonly required: string;
}

export interface SourceView {
  readonly id: string;
  readonly kind: Kind;
  readonly title: string;
  /** Plain decimals and ids, empty when the kind has none. */
  readonly amount: string;
  readonly currency: Currency;
  readonly accountId: string;
  readonly line: "qualified" | "unqualified";
  readonly lender: string;
  readonly note: string;
  readonly monthly: string;
  readonly months: string;
}

export const KIND_LABELS: Record<Kind, string> = {
  savings_plan: "תוכנית חיסכון",
  fund_withdrawal: "משיכה מקרן",
  rsu_sale: "מכירת RSU",
  loan: "הלוואה",
  other: "אחר",
};

const KINDS: readonly Kind[] = ["savings_plan", "fund_withdrawal", "rsu_sale", "loan", "other"];

const SYMBOL: Record<Currency, string> = { ILS: "₪", USD: "$" };

// --- small pieces ---------------------------------------------------------------------

const FIELD =
  "h-10 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm text-stone-900 transition-[border-color,box-shadow] placeholder:text-stone-400 hover:border-stone-300 focus:border-stone-400 focus:ring-4 focus:ring-stone-900/5 focus:outline-none";

function Label({ htmlFor, children, hint }: { htmlFor?: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-stone-700">
        {children}
      </label>
      {hint === undefined ? null : <span className="text-xs text-stone-400">{hint}</span>}
    </div>
  );
}

function MoneyInput({ id, name, defaultValue, currency }: { id: string; name: string; defaultValue?: string; currency: Currency }) {
  return (
    <div className="relative">
      <input
        id={id}
        name={name}
        defaultValue={defaultValue}
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        className={`${FIELD} tabular pl-8 text-left`}
      />
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-stone-400">{SYMBOL[currency]}</span>
    </div>
  );
}

function SelectField({
  id,
  name,
  value,
  defaultValue,
  onChange,
  children,
}: {
  id: string;
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      id={id}
      name={name}
      value={value}
      defaultValue={defaultValue}
      onChange={onChange === undefined ? undefined : (event) => onChange(event.target.value)}
      className={`${FIELD} appearance-none`}
    >
      {children}
    </select>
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

/** Run a write once; on success close, toast and follow `href`; on refusal keep the dialog open. */
function useWrite(onDone: () => void) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const router = useRouter();
  const pathname = usePathname();
  const run = (write: () => Promise<PlannedActionResult>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    start(async () => {
      try {
        const result = await write();
        if (!result.ok) {
          setError(result.message);
          return;
        }
        onDone();
        toast(result.message);
        if (result.href !== undefined && result.href !== pathname) router.push(result.href as Route);
        else router.refresh();
      } finally {
        busy.current = false;
      }
    });
  };
  return { pending, error, run, clear: () => setError(null) };
}

function Footer({ form, pending, label, busy, onCancel, extra }: {
  form: string;
  pending: boolean;
  label: string;
  busy: string;
  onCancel: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-2">
      <div>{extra}</div>
      <div className="flex gap-2">
        <SheetButton onClick={onCancel}>ביטול</SheetButton>
        <SheetButton kind="primary" type="submit" form={form} disabled={pending}>
          {pending ? busy : label}
        </SheetButton>
      </div>
    </div>
  );
}

// --- the Planned Project ----------------------------------------------------------------

function ProjectFields({ project }: { project: ProjectView | null }) {
  const ids = useId();
  const [currency, setCurrency] = useState<Currency>(project?.currency ?? "USD");
  return (
    <div className="grid gap-4">
      <div>
        <Label htmlFor={`${ids}-name`}>שם</Label>
        <input id={`${ids}-name`} name="name" defaultValue={project?.name} required maxLength={60} placeholder="CGM 3" className={FIELD} />
      </div>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <div>
          <Label htmlFor={`${ids}-required`}>דרוש</Label>
          <MoneyInput id={`${ids}-required`} name="required" defaultValue={project?.required} currency={currency} />
        </div>
        <div>
          <Label htmlFor={`${ids}-currency`}>מטבע</Label>
          <SelectField id={`${ids}-currency`} name="currency" value={currency} onChange={(value) => setCurrency(value as Currency)}>
            <option value="USD">USD</option>
            <option value="ILS">ILS</option>
          </SelectField>
        </div>
      </div>
    </div>
  );
}

export function NewPlannedProjectButton() {
  const [open, setOpen] = useState(false);
  const write = useWrite(() => setOpen(false));
  const close = () => {
    write.clear();
    setOpen(false);
  };
  const form = "new-planned-project";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 text-sm font-medium text-white transition-colors hover:bg-stone-700"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
          <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </svg>
        פרויקט בתכנון
      </button>
      <Sheet
        open={open}
        onClose={close}
        title="פרויקט בתכנון"
        footer={<Footer form={form} pending={write.pending} label="יצירה" busy="יוצר…" onCancel={close} />}
      >
        <form
          id={form}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            write.run(() => createPlannedProjectAction(data));
          }}
        >
          <ProjectFields project={null} />
          <ErrorLine message={write.error} />
        </form>
      </Sheet>
    </>
  );
}

export function PlannedProjectActions({ project }: { project: ProjectView }) {
  const [sheet, setSheet] = useState<"edit" | "delete" | null>(null);
  const close = () => {
    edit.clear();
    remove.clear();
    setSheet(null);
  };
  const edit = useWrite(() => setSheet(null));
  const remove = useWrite(() => setSheet(null));
  const form = "edit-planned-project";
  return (
    <>
      <SheetButton onClick={() => setSheet("edit")} className="h-9">
        עריכה
      </SheetButton>
      <Sheet
        open={sheet === "edit"}
        onClose={close}
        title={project.name}
        footer={
          <Footer
            form={form}
            pending={edit.pending}
            label="שמירה"
            busy="שומר…"
            onCancel={close}
            extra={
              <SheetButton kind="quiet-danger" onClick={() => setSheet("delete")}>
                מחיקה
              </SheetButton>
            }
          />
        }
      >
        <form
          id={form}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            edit.run(() => updatePlannedProjectAction(project.id, data));
          }}
        >
          <ProjectFields project={project} />
          <ErrorLine message={edit.error} />
        </form>
      </Sheet>
      <Sheet
        open={sheet === "delete"}
        onClose={close}
        title={`מחיקת ${project.name}`}
        footer={
          <div className="flex w-full justify-end gap-2">
            <SheetButton onClick={() => setSheet("edit")}>חזרה</SheetButton>
            <SheetButton kind="danger" disabled={remove.pending} onClick={() => remove.run(() => deletePlannedProjectAction(project.id))}>
              {remove.pending ? "מוחק…" : "מחיקה"}
            </SheetButton>
          </div>
        }
      >
        <ul className="space-y-1.5 text-sm text-stone-700">
          <li>הייעודים בקרנות חוזרים לפנוי.</li>
          <li>תוכניות החיסכון נשארות בחסכונות, עם הכסף שלהן.</li>
        </ul>
        <ErrorLine message={remove.error} />
      </Sheet>
    </>
  );
}

// --- Funding Sources --------------------------------------------------------------------

function KindPicker({ kind, setKind }: { kind: Kind; setKind: (kind: Kind) => void }) {
  return (
    <div role="radiogroup" aria-label="סוג המקור" className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
      {KINDS.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={kind === option}
          data-kind={option}
          onClick={() => setKind(option)}
          className={`h-9 rounded-xl px-2 text-[13px] font-medium transition-colors ${
            kind === option ? "bg-stone-900 text-white" : "bg-white text-stone-700 ring-1 ring-stone-900/10 hover:bg-stone-50"
          }`}
        >
          {KIND_LABELS[option]}
        </button>
      ))}
    </div>
  );
}

function SourceFields({
  kind,
  source,
  funds,
  rsu,
  projectCurrency,
}: {
  kind: Kind;
  source: SourceView | null;
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
  projectCurrency: Currency;
}) {
  const ids = useId();
  const [currency, setCurrency] = useState<Currency>(source?.currency ?? projectCurrency);
  const [line, setLine] = useState<"qualified" | "unqualified">(source?.line ?? "qualified");
  const chosenLine = rsu.find((option) => option.line === line);

  switch (kind) {
    case "savings_plan":
      return (
        <div className="grid gap-4">
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <div>
              <Label htmlFor={`${ids}-monthly`}>לחודש</Label>
              <MoneyInput id={`${ids}-monthly`} name="monthly" defaultValue={source?.monthly} currency="ILS" />
            </div>
            <div>
              <Label htmlFor={`${ids}-months`}>חודשים</Label>
              <input id={`${ids}-months`} name="months" defaultValue={source?.months} inputMode="numeric" dir="ltr" className={`${FIELD} tabular text-left`} />
            </div>
          </div>
          {source === null ? (
            <div>
              <Label htmlFor={`${ids}-fund`}>קרן</Label>
              <SelectField id={`${ids}-fund`} name="accountId">
                {funds.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}
        </div>
      );
    case "fund_withdrawal":
      return (
        <div className="grid gap-4">
          <div>
            <Label htmlFor={`${ids}-fund`}>קרן</Label>
            <SelectField id={`${ids}-fund`} name="accountId" defaultValue={source?.accountId}>
              {funds.map((fund) => (
                <option key={fund.id} value={fund.id}>
                  {fund.name} · {fund.free}
                </option>
              ))}
            </SelectField>
          </div>
          <div>
            <Label htmlFor={`${ids}-amount`}>סכום</Label>
            <MoneyInput id={`${ids}-amount`} name="amount" defaultValue={source?.amount} currency="ILS" />
          </div>
        </div>
      );
    case "rsu_sale":
      return (
        <div className="grid gap-4">
          <div role="radiogroup" aria-label="שורת RSU" className="grid grid-cols-2 gap-2">
            {rsu.map((option) => (
              <label
                key={option.line}
                className={`cursor-pointer rounded-xl p-3 text-sm ring-1 transition-colors ${
                  line === option.line ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-800 ring-stone-900/10 hover:bg-stone-50"
                }`}
              >
                <input
                  type="radio"
                  name="line"
                  value={option.line}
                  checked={line === option.line}
                  onChange={() => setLine(option.line)}
                  className="sr-only"
                />
                <span className="block font-medium">{option.name}</span>
                <span className="tabular block text-xs opacity-75">
                  {option.value ?? "אין מחיר"} · מס {option.tax}
                </span>
              </label>
            ))}
          </div>
          <div>
            <Label htmlFor={`${ids}-amount`} hint={chosenLine?.value === null || chosenLine === undefined ? undefined : `עד ${chosenLine.value}`}>
              סכום ברוטו
            </Label>
            <MoneyInput id={`${ids}-amount`} name="amount" defaultValue={source?.amount} currency="USD" />
          </div>
        </div>
      );
    case "loan":
    case "other":
      return (
        <div className="grid gap-4">
          <div>
            <Label htmlFor={`${ids}-who`}>{kind === "loan" ? "מלווה" : "תיאור"}</Label>
            <input
              id={`${ids}-who`}
              name={kind === "loan" ? "lender" : "note"}
              defaultValue={kind === "loan" ? source?.lender : source?.note}
              required={kind === "loan"}
              maxLength={60}
              className={FIELD}
            />
          </div>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div>
              <Label htmlFor={`${ids}-amount`}>סכום</Label>
              <MoneyInput id={`${ids}-amount`} name="amount" defaultValue={source?.amount} currency={currency} />
            </div>
            <div>
              <Label htmlFor={`${ids}-currency`}>מטבע</Label>
              <SelectField id={`${ids}-currency`} name="currency" value={currency} onChange={(value) => setCurrency(value as Currency)}>
                <option value="USD">USD</option>
                <option value="ILS">ILS</option>
              </SelectField>
            </div>
          </div>
        </div>
      );
  }
}

function SourceForm({
  id,
  projectId,
  source,
  funds,
  rsu,
  projectCurrency,
  write,
}: {
  id: string;
  projectId: string;
  source: SourceView | null;
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
  projectCurrency: Currency;
  write: ReturnType<typeof useWrite>;
}) {
  const [kind, setKind] = useState<Kind>(source?.kind ?? "savings_plan");
  return (
    <form
      id={id}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        data.set("kind", kind);
        write.run(() => saveSourceAction(projectId, source?.id ?? null, data));
      }}
    >
      {source === null ? (
        <div className="mb-5">
          <KindPicker
            kind={kind}
            setKind={(next) => {
              write.clear();
              setKind(next);
            }}
          />
        </div>
      ) : null}
      <SourceFields key={kind} kind={kind} source={source} funds={funds} rsu={rsu} projectCurrency={projectCurrency} />
      <ErrorLine message={write.error} />
    </form>
  );
}

export function AddSourceButton({
  projectId,
  funds,
  rsu,
  projectCurrency,
}: {
  projectId: string;
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
  projectCurrency: Currency;
}) {
  const [open, setOpen] = useState(false);
  const write = useWrite(() => setOpen(false));
  const close = () => {
    write.clear();
    setOpen(false);
  };
  const form = "add-source";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 text-sm font-medium text-white transition-colors hover:bg-stone-700"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
          <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </svg>
        מקור מימון
      </button>
      <Sheet
        open={open}
        onClose={close}
        title="מקור מימון"
        footer={<Footer form={form} pending={write.pending} label="הוספה" busy="מוסיף…" onCancel={close} />}
      >
        <SourceForm id={form} projectId={projectId} source={null} funds={funds} rsu={rsu} projectCurrency={projectCurrency} write={write} />
      </Sheet>
    </>
  );
}

export function SourceActions({
  projectId,
  source,
  funds,
  rsu,
  projectCurrency,
}: {
  projectId: string;
  source: SourceView;
  funds: readonly FundOption[];
  rsu: readonly RsuOption[];
  projectCurrency: Currency;
}) {
  const [sheet, setSheet] = useState<"edit" | "remove" | null>(null);
  const edit = useWrite(() => setSheet(null));
  const remove = useWrite(() => setSheet(null));
  const close = () => {
    edit.clear();
    remove.clear();
    setSheet(null);
  };
  const form = `edit-source-${source.id}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setSheet("edit")}
        className="rounded-lg px-2 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900"
      >
        עריכה
      </button>
      <Sheet
        open={sheet === "edit"}
        onClose={close}
        title={source.title}
        subtitle={KIND_LABELS[source.kind]}
        footer={
          <Footer
            form={form}
            pending={edit.pending}
            label="שמירה"
            busy="שומר…"
            onCancel={close}
            extra={
              <SheetButton kind="quiet-danger" onClick={() => setSheet("remove")}>
                הסרה
              </SheetButton>
            }
          />
        }
      >
        <SourceForm id={form} projectId={projectId} source={source} funds={funds} rsu={rsu} projectCurrency={projectCurrency} write={edit} />
      </Sheet>
      <Sheet
        open={sheet === "remove"}
        onClose={close}
        title={`הסרת ${source.title}`}
        footer={
          <div className="flex w-full justify-end gap-2">
            <SheetButton onClick={() => setSheet("edit")}>חזרה</SheetButton>
            <SheetButton kind="danger" disabled={remove.pending} onClick={() => remove.run(() => removeSourceAction(source.id))}>
              {remove.pending ? "מסיר…" : "הסרה"}
            </SheetButton>
          </div>
        }
      >
        <p className="text-sm text-stone-700">
          {source.kind === "savings_plan"
            ? "התוכנית נשארת בחסכונות עם הכסף שלה, כתוכנית רגילה."
            : source.kind === "fund_withdrawal"
              ? "הייעוד בקרן חוזר לפנוי."
              : "המקור יוסר מהפרויקט."}
        </p>
        <ErrorLine message={remove.error} />
      </Sheet>
    </>
  );
}
