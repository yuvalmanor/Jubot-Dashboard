import { type Money, format, isZero } from "@/domain/money/money";
import { ASSET_CLASSES, ASSET_CLASS_LABELS } from "@/domain/where-is-the-money/account";
import { type StoredRate } from "@/domain/where-is-the-money/rate-history";
import { type ReturnRow, type ReturnsReading, type ShekelReturnFigures } from "@/domain/where-is-the-money/returns";
import { type CalendarDate, dateKey, formatDate } from "@/domain/time/calendar-date";

import { type MapViewParams, viewFields } from "./view-params";

/**
 * תשואה — pick two dates and see, per line, per Asset Class and in total, what
 * changed, what of it was put in, and what was earned. For a dollar line, what the
 * dollar itself did is set apart. Every figure comes out of Returns; this only
 * draws it.
 */

export interface ReturnsSection {
  /** The dates in the form: the picked ones, or the defaults offered. */
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  /** The reading, once two dates were picked. */
  readonly reading: ReturnsReading | null;
  readonly rateFrom: StoredRate | null;
  readonly rateTo: StoredRate | null;
  /** What the view leaves out, and why — RSU, for now. */
  readonly notes: readonly string[];
}

const PAGE = "/where-is-the-money";

function signed(amount: Money): string {
  const text = format(amount, { withMinorUnits: false });
  return amount.minorUnits > 0 ? `+${text}` : text;
}

function Figure({ amount, strong = false }: { amount: Money; strong?: boolean }) {
  const tone = amount.minorUnits < 0 ? "text-red-700" : "";
  return <bdi className={`tabular ${strong ? "font-semibold" : ""} ${tone}`}>{signed(amount)}</bdi>;
}

function RateLine({ label, rate }: { label: string; rate: StoredRate | null }) {
  return (
    <span>
      {label}:{" "}
      {rate === null ? (
        <span className="text-amber-800">אין שער שמור</span>
      ) : (
        <>
          <bdi className="tabular">{rate.rate.rate}</bdi> ₪ לדולר, מיום {formatDate(rate.on)}
          {rate.official ? null : " (לא של בנק ישראל)"}
        </>
      )}
    </span>
  );
}

export function ReturnsView({ section, view }: { section: ReturnsSection; view: MapViewParams }) {
  // The dates are this form's own fields; every other reading of the page rides along.
  const carried = Object.entries(viewFields({ ...view, from: null, to: null }));
  const { reading } = section;
  return (
    <section
      id="returns"
      className="rounded-card bg-surface shadow-card p-5 sm:p-6"
      aria-labelledby="returns-heading"
      data-testid="returns"
    >
      <details open={reading !== null}>
        <summary className="cursor-pointer">
          <h2 id="returns-heading" className="inline text-lg font-semibold">
            תשואה
          </h2>
          <span className="ms-2 text-sm text-stone-500">מה השתנה בין שני תאריכים, כמה מזה הופקד וכמה הורווח</span>
        </summary>

        <form action={`${PAGE}#returns`} method="get" className="mt-4 flex flex-wrap items-end gap-3">
          {carried.map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="block text-sm">
            <span className="block text-stone-600">מתאריך</span>
            <input
              type="date"
              name="from"
              required
              defaultValue={dateKey(section.from)}
              className="mt-0.5 rounded-md bg-sunken px-2 py-1"
            />
          </label>
          <label className="block text-sm">
            <span className="block text-stone-600">עד תאריך</span>
            <input
              type="date"
              name="to"
              required
              defaultValue={dateKey(section.to)}
              className="mt-0.5 rounded-md bg-sunken px-2 py-1"
            />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-700"
          >
            חישוב
          </button>
        </form>

        {reading === null ? null : <ReturnsTable section={section} reading={reading} />}
      </details>
    </section>
  );
}

function ReturnsTable({ section, reading }: { section: ReturnsSection; reading: ReturnsReading }) {
  const anyDollar = reading.rows.some((row) => row.line.currency !== "ILS");
  return (
    <div className="mt-5 space-y-3">
      <p className="text-sm text-stone-600">
        מ־{formatDate(reading.from)} עד {formatDate(reading.to)}. הכול בשקלים.
        {anyDollar ? (
          <span className="block text-xs text-stone-500">
            <RateLine label="שער בתחילה" rate={section.rateFrom} /> · <RateLine label="שער בסוף" rate={section.rateTo} />
          </span>
        ) : null}
      </p>

      {reading.rows.length === 0 ? (
        <p className="text-sm text-stone-500">אין יתרות בטווח הזה.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="text-xs text-stone-500">
                <th scope="col" className="py-1 text-start font-medium">
                  חשבון
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  שינוי
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  הפקדות
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  מזה שער הדולר
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  תשואה
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-900/5">
              {reading.rows.map((row) => (
                <LineRow key={row.line.id} row={row} />
              ))}
            </tbody>
            <tbody className="border-t-2 border-stone-900/10">
              {ASSET_CLASSES.map((assetClass) => (
                <TotalRow
                  key={assetClass}
                  label={ASSET_CLASS_LABELS[assetClass]}
                  figures={reading.byAssetClass[assetClass]}
                  testId={`returns-${assetClass}`}
                />
              ))}
              <TotalRow label="סך הכול" figures={reading.total} strong testId="returns-total" />
            </tbody>
          </table>
        </div>
      )}

      {reading.unconverted.length === 0 ? null : (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
          אין שער דולר שמור לתאריך ההתחלה, ולכן אלה אינם נספרים בסכומים בשקלים:{" "}
          {reading.unconverted.map((row) => row.line.name).join(", ")}.
        </p>
      )}
      {section.notes.map((note) => (
        <p key={note} className="rounded-md bg-sunken/60 px-3 py-2 text-sm text-stone-600" role="note">
          {note}
        </p>
      ))}
    </div>
  );
}

function statusOf(row: ReturnRow): string | null {
  if (row.line.opening === null && row.line.closing === null) return "נפתח ונסגר בטווח";
  if (row.line.opening === null) return "נוסף בטווח — הסכום הראשון נספר כהפקדה";
  if (row.line.closing === null) return "נסגר בטווח — הסכום האחרון נספר כמשיכה";
  return null;
}

function LineRow({ row }: { row: ReturnRow }) {
  const { line, native, inShekels } = row;
  const status = statusOf(row);
  const dollar = line.currency !== "ILS";
  return (
    <tr className="align-top" data-return={line.id}>
      <th scope="row" className="py-2 text-start font-normal">
        <bdi className="font-medium">{line.name}</bdi>
        <span className="block text-xs text-stone-500">
          {ASSET_CLASS_LABELS[line.assetClass]}
          {status === null ? null : ` · ${status}`}
        </span>
      </th>
      {inShekels === null ? (
        <>
          <td className="py-2 text-end text-xs text-stone-500" colSpan={3}>
            אין שער לתאריך ההתחלה · בדולרים: שינוי <Figure amount={native.change} />, הפקדות{" "}
            <Figure amount={native.contributions} />
          </td>
          <td className="py-2 text-end">
            <Figure amount={native.return} strong />
          </td>
        </>
      ) : (
        <>
          <Cell amount={inShekels.change} native={dollar ? native.change : null} />
          <Cell amount={inShekels.contributions} native={dollar ? native.contributions : null} />
          <td className="py-2 text-end">{dollar ? <Figure amount={inShekels.rateEffect} /> : <Dash />}</td>
          <Cell amount={inShekels.return} native={dollar ? native.return : null} strong />
        </>
      )}
    </tr>
  );
}

function Dash() {
  return <span className="text-stone-400">—</span>;
}

function Cell({ amount, native, strong = false }: { amount: Money; native: Money | null; strong?: boolean }) {
  return (
    <td className="py-2 text-end">
      <Figure amount={amount} strong={strong} />
      {native === null ? null : (
        <span className="block text-xs text-stone-500">
          <Figure amount={native} />
        </span>
      )}
    </td>
  );
}

function TotalRow({
  label,
  figures,
  strong = false,
  testId,
}: {
  label: string;
  figures: ShekelReturnFigures;
  strong?: boolean;
  testId: string;
}) {
  return (
    <tr className={strong ? "font-semibold" : "text-stone-700"} data-testid={testId}>
      <th scope="row" className="py-1.5 text-start font-medium">
        {label}
      </th>
      <td className="py-1.5 text-end">
        <Figure amount={figures.change} strong={strong} />
      </td>
      <td className="py-1.5 text-end">
        <Figure amount={figures.contributions} strong={strong} />
      </td>
      <td className="py-1.5 text-end">
        {isZero(figures.rateEffect) ? <Dash /> : <Figure amount={figures.rateEffect} strong={strong} />}
      </td>
      <td className="py-1.5 text-end">
        <Figure amount={figures.return} strong={strong} />
      </td>
    </tr>
  );
}
