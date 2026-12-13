import { type Money, format, isZero, toMajorUnits } from "@/domain/money/money";
import {
  type FiguresIn,
  type FundingSource,
  type PlannedProjectReading,
  RSU_LINE_NAMES,
} from "@/domain/projects/planned-project";

/**
 * The pieces of a Planned Project drawn on the server: its three figures and its
 * one bar, coloured by source. The list on /projects and the project's own page
 * draw the same bar from the same reading.
 */

export const SOURCE_HUES = ["#2a78d6", "#eb6834", "#1baf7a", "#8a5cd1", "#d14f8a", "#b8860b", "#0f766e"] as const;

export function whole(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

/** What a source is called on the page: "משיכה מאיילון", "RSU · עברו שנתיים". */
export function sourceTitle(source: FundingSource, names: { account: (id: string) => string; plan: (id: string) => string }): string {
  switch (source.kind) {
    case "savings_plan":
      return `חיסכון · ${names.plan(source.planId)}`;
    case "fund_withdrawal":
      return `משיכה מ${names.account(source.accountId)}`;
    case "rsu_sale":
      return `RSU · ${RSU_LINE_NAMES[source.line]}`;
    case "loan":
      return `הלוואה · ${source.lender}`;
    case "other":
      return source.note ?? "אחר";
  }
}

/**
 * דרוש, מכוסה, חסר — or מעבר לנדרש once the sources bring more. A dollar Project
 * also shows each figure in shekels, small, beneath it.
 */
export function ThreeFigures({
  reading,
  size = "large",
  shekels = null,
}: {
  reading: PlannedProjectReading;
  size?: "large" | "small";
  shekels?: FiguresIn | null;
}) {
  const big = size === "large" ? "text-2xl sm:text-[28px]" : "text-base";
  const over = !isZero(reading.beyond);
  const second = (amount: Money | undefined, figure: string) =>
    amount === undefined ? null : (
      <dd className="tabular text-xs text-stone-500" data-shekels={figure}>
        <bdi>≈ {whole(amount)}</bdi>
      </dd>
    );
  return (
    <dl className="grid grid-cols-3 gap-3" data-figures={reading.project.id}>
      <div>
        <dt className="text-xs text-stone-500">דרוש</dt>
        <dd className={`tabular font-semibold text-stone-900 ${big}`} data-figure="needed">
          <bdi>{whole(reading.needed)}</bdi>
        </dd>
        {second(shekels?.needed, "needed")}
      </div>
      <div>
        <dt className="text-xs text-stone-500">מכוסה</dt>
        <dd className={`tabular font-semibold text-emerald-700 ${big}`} data-figure="covered">
          <bdi>{whole(reading.covered)}</bdi>
        </dd>
        {second(shekels?.covered, "covered")}
      </div>
      <div>
        <dt className="text-xs text-stone-500">{over ? "מעבר לנדרש" : "חסר"}</dt>
        <dd className={`tabular font-semibold ${over ? "text-stone-900" : isZero(reading.missing) ? "text-stone-400" : "text-red-700"} ${big}`} data-figure="missing">
          <bdi>{whole(over ? reading.beyond : reading.missing)}</bdi>
        </dd>
        {second(over ? shekels?.beyond : shekels?.missing, "missing")}
      </div>
    </dl>
  );
}

/**
 * One bar: a segment per source, as long as what it brings in the Project's
 * currency, then what is missing, hatched. A Savings Plan's segment is solid as far
 * as it has saved and pale for the rest.
 */
export function FundingBar({
  reading,
  titles,
  legend = true,
}: {
  reading: PlannedProjectReading;
  titles: ReadonlyMap<string, string>;
  legend?: boolean;
}) {
  const counted = reading.sources.filter((source) => source.inProject !== null && !isZero(source.inProject));
  const wholeBar = Math.max(toMajorUnits(reading.needed), toMajorUnits(reading.covered));
  const width = (amount: Money) => (wholeBar <= 0 ? 0 : (toMajorUnits(amount) / wholeBar) * 100);
  return (
    <div data-bar={reading.project.id}>
      <div
        className="flex h-3 overflow-hidden rounded-full bg-stone-100"
        role="img"
        aria-label={[
          ...counted.map((source) => `${titles.get(source.source.id) ?? ""} ${whole(source.inProject!)}`),
          isZero(reading.missing) ? null : `חסר ${whole(reading.missing)}`,
        ]
          .filter((part) => part !== null)
          .join(", ")}
      >
        {counted.map((source) => {
          const hue = SOURCE_HUES[reading.sources.indexOf(source) % SOURCE_HUES.length];
          const share =
            source.saved !== null && toMajorUnits(source.amount) > 0
              ? Math.max(0, Math.min(1, toMajorUnits(source.saved) / toMajorUnits(source.amount)))
              : 1;
          return (
            <div key={source.source.id} className="flex h-full" style={{ width: `${width(source.inProject!)}%` }} data-segment={source.source.id}>
              <div style={{ width: `${share * 100}%`, backgroundColor: hue }} />
              <div style={{ width: `${(1 - share) * 100}%`, backgroundColor: hue, opacity: 0.35 }} />
            </div>
          );
        })}
        {isZero(reading.missing) ? null : (
          <div
            data-segment="missing"
            style={{
              width: `${width(reading.missing)}%`,
              backgroundImage: "repeating-linear-gradient(45deg, #d6d3d1 0 3px, #f5f5f4 3px 6px)",
            }}
          />
        )}
      </div>
      {legend ? (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-stone-600">
          {counted.map((source) => (
            <li key={source.source.id} className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: SOURCE_HUES[reading.sources.indexOf(source) % SOURCE_HUES.length] }}
              />
              <bdi>{titles.get(source.source.id)}</bdi> <bdi className="tabular font-medium text-stone-800">{whole(source.inProject!)}</bdi>
            </li>
          ))}
          {isZero(reading.missing) ? null : (
            <li className="flex items-center gap-1 text-stone-500">
              <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-stone-300" />
              חסר <bdi className="tabular font-medium">{whole(reading.missing)}</bdi>
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
