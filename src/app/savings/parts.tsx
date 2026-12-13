import { type Money, format } from "@/domain/money/money";
import type { PlanCard } from "@/domain/savings/savings-plan";
import type { CalendarMonth } from "@/domain/time/calendar-month";

import type { SavingsErrorCode } from "./actions";

/** The pieces חסכונות and a plan's page share. */

export function shekels(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

export function shortMonth(month: CalendarMonth): string {
  return `${month.month}.${String(month.year % 100).padStart(2, "0")}`;
}

function monthLabel(card: PlanCard): string {
  return card.of === null ? `חודש ${card.month}` : `חודש ${card.month} מתוך ${card.of}`;
}

/** "הושלם", "הסתיים · X מתוך Y", "נמשכה", or how far behind its pace an active plan is. */
export function StatusTag({ card }: { card: PlanCard }) {
  if (card.status === "completed") {
    return <span className="rounded-full bg-emerald-50 px-2 py-px text-xs font-medium text-emerald-800">הושלם</span>;
  }
  if (card.status === "ended_short" && card.kind === "target") {
    return (
      <span className="rounded-full bg-amber-50 px-2 py-px text-xs font-medium text-amber-900">
        הסתיים · <bdi className="tabular">{shekels(card.saved)}</bdi> מתוך <bdi className="tabular">{shekels(card.target)}</bdi>
      </span>
    );
  }
  if (card.status === "archived") {
    return <span className="rounded-full bg-stone-100 px-2 py-px text-xs font-medium text-stone-600">נמשכה</span>;
  }
  if (card.behind !== null) {
    return (
      <span className="rounded-full bg-amber-50 px-2 py-px text-xs font-medium text-amber-900">
        בפיגור <bdi className="tabular">{shekels(card.behind)}</bdi>
      </span>
    );
  }
  return null;
}

export function PlanFigures({ card }: { card: PlanCard }) {
  const running = card.status === "active";
  if (card.status === "archived") {
    return (
      <p className="tabular mt-2 text-sm text-stone-700">
        נמשכו <bdi className="text-lg font-semibold text-stone-900">{shekels(card.withdrawn)}</bdi>
        {card.kind === "target" ? (
          <span className="text-stone-500">
            {" "}
            · יעד <bdi>{shekels(card.target)}</bdi>
          </span>
        ) : null}
      </p>
    );
  }
  if (card.kind === "target") {
    return (
      <div className="mt-2">
        <p className="tabular text-sm text-stone-700">
          <bdi className="text-lg font-semibold text-stone-900">{shekels(card.saved)}</bdi> /{" "}
          <bdi>{shekels(card.target)}</bdi>
          {running ? <span className="text-stone-500"> · {monthLabel(card)}</span> : null}
        </p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100" role="img" aria-label={`${Math.round(card.progress * 100)}%`}>
          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${card.progress * 100}%` }} />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <p className="tabular text-sm text-stone-700">
        הופקדו <bdi className="text-lg font-semibold text-stone-900">{shekels(card.saved)}</bdi> מאז{" "}
        <bdi>{shortMonth(card.since)}</bdi>
        {card.of === null || !running ? null : <span className="text-stone-500"> · {monthLabel(card)}</span>}
      </p>
      <Sparkline points={card.series.map((point) => point.total.minorUnits)} />
    </div>
  );
}

/** "50,000 מגדל · 40,000 הראל". */
export function SplitLine({ card, accountName }: { card: PlanCard; accountName: (id: string) => string }) {
  if (card.split.length === 0) return null;
  return (
    <p className="mt-2 text-xs text-stone-500" data-split="true">
      {card.split.map((share, index) => (
        <span key={share.accountId}>
          {index === 0 ? null : " · "}
          <bdi className="tabular text-stone-700">{shekels(share.amount)}</bdi> <bdi>{accountName(share.accountId)}</bdi>
        </span>
      ))}
    </p>
  );
}

/** The small cumulative line under a plan without a target. */
function Sparkline({ points }: { points: readonly number[] }) {
  if (points.length < 2) return null;
  const width = 160;
  const height = 28;
  const max = Math.max(...points, 1);
  const step = width / (points.length - 1);
  const path = points
    .map((value, index) => `${index === 0 ? "M" : "L"}${(index * step).toFixed(1)},${(height - (Math.max(value, 0) / max) * height).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-7 w-40" aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-emerald-600" />
    </svg>
  );
}

export const INPUT = "tabular w-full rounded-md border border-stone-300 px-2 py-1.5 text-left text-sm";

export function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="tabular mt-1 text-lg font-semibold text-stone-900">{children}</dd>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs text-stone-500">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}

export function PrimaryButton({ children }: { children: React.ReactNode }) {
  return (
    <button type="submit" className="rounded-lg bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-700">
      {children}
    </button>
  );
}

export function SecondaryButton({ children }: { children: React.ReactNode }) {
  return (
    <button
      type="submit"
      className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 hover:bg-stone-50"
    >
      {children}
    </button>
  );
}

const ERROR_MESSAGES: Record<SavingsErrorCode, string> = {
  "bad-plan": "פרטי התוכנית אינם תקינים.",
  "bad-amount": "הסכום אינו תקין.",
  refused: "הפעולה נדחתה.",
  failed: "הפעולה נכשלה.",
};

function doneMessage(done: string): string {
  const [verb, rest = ""] = done.split(/:(.*)/s);
  switch (verb) {
    case "source":
      return 'העו"ש נשמר';
    case "source-balance":
      return 'יתרת העו"ש עודכנה';
    case "plan":
      return `נוצרה תוכנית: ${rest}`;
    case "deposited":
      return rest === "1" ? "ההפקדה נרשמה" : `נרשמו ${rest} הפקדות`;
    case "undone":
      return "ההפקדה בוטלה";
    case "edited":
      return "התוכנית עודכנה";
    case "extended":
      return "התוכנית הוארכה";
    case "assigned":
      return "הפנוי יועד לתוכנית";
    case "withdrawn":
      return `נמשכו ${rest}`;
    default:
      return "נשמר";
  }
}

export function Notices({ error, detail, done }: { error?: string; detail?: string; done?: string }) {
  if (error !== undefined && error in ERROR_MESSAGES) {
    return (
      <div className="rounded-lg bg-red-50 p-4" role="alert">
        <p className="font-medium text-red-900">{ERROR_MESSAGES[error as SavingsErrorCode]}</p>
        {detail === undefined ? null : (
          <p className="mt-1 text-sm text-red-800">
            <bdi>{detail}</bdi>
          </p>
        )}
      </div>
    );
  }
  if (done === undefined) return null;
  return (
    <div className="rounded-lg bg-emerald-50 p-4" role="status">
      <p className="font-medium text-emerald-900">
        <bdi>{doneMessage(done)}</bdi>
      </p>
    </div>
  );
}
