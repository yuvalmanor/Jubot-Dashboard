import { type Money, format, isZero, toMajorUnits } from "@/domain/money/money";
import type { FundBreakdown } from "@/domain/savings/earmarks";

/**
 * One fund as one bar: its Earmarks, then פנוי or חסר. The same component on
 * חסכונות ("לפי קרן") and on מיפוי (a fund, opened), fed the same breakdown from
 * src/domain/savings/earmarks.ts, so a fund reads the same wherever it is looked at.
 *
 * An Earmark's colour is its place in the fund's list, which both pages read in
 * the same order. Each Earmark is drawn at its full size; when the fund is short,
 * the bar is as long as the Earmarks and its last stretch — as long as חסר — is
 * hatched red over them: the money the plans count on that is not there.
 */

const EARMARK_HUES = ["#2a78d6", "#eb6834", "#1baf7a", "#8a5cd1", "#d14f8a", "#b8860b"] as const;
const FREE_HUE = "#d6d3d1";
const MISSING_HUE = "#dc2626";

function shekels(amount: Money): string {
  return format(amount, { withMinorUnits: false });
}

export function EarmarkBar({
  breakdown,
  names,
  label,
}: {
  breakdown: FundBreakdown;
  /** The owner's name for each Earmark, by plan or Planned Project id. */
  names: ReadonlyMap<string, string>;
  label: string;
}) {
  const { balance, earmarks, free, missing } = breakdown;
  const whole = Math.max(toMajorUnits(balance), toMajorUnits(breakdown.earmarked), 0);
  const width = (amount: Money) => (whole === 0 ? 0 : (toMajorUnits(amount) / whole) * 100);
  const segments = [
    ...earmarks.map((earmark, index) => ({
      key: earmark.ownerId,
      name: names.get(earmark.ownerId) ?? "—",
      amount: earmark.amount,
      hue: EARMARK_HUES[index % EARMARK_HUES.length],
    })),
    ...(isZero(free) ? [] : [{ key: "free", name: "פנוי", amount: free, hue: FREE_HUE }]),
  ];

  return (
    <div data-earmarks={label}>
      <div
        className="relative flex h-2.5 overflow-hidden rounded-full bg-stone-100"
        role="img"
        aria-label={`${label}: ${segments.map((segment) => `${segment.name} ${shekels(segment.amount)}`).join(", ")}${
          isZero(missing) ? "" : `, חסר ${shekels(missing)}`
        }`}
      >
        {segments.map((segment) => (
          <div key={segment.key} style={{ width: `${width(segment.amount)}%`, backgroundColor: segment.hue }} />
        ))}
        {isZero(missing) ? null : (
          <div
            data-missing="true"
            className="absolute inset-y-0"
            style={{
              insetInlineEnd: 0,
              width: `${width(missing)}%`,
              backgroundImage: `repeating-linear-gradient(45deg, ${MISSING_HUE} 0 3px, #fecaca 3px 6px)`,
            }}
          />
        )}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-stone-600">
        {segments.map((segment) => (
          <li key={segment.key} className="flex items-center gap-1" data-earmark={segment.key}>
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: segment.hue }} />
            <bdi>{segment.name}</bdi> <bdi className="tabular font-medium text-stone-800">{shekels(segment.amount)}</bdi>
          </li>
        ))}
        {isZero(missing) ? null : (
          <li className="flex items-center gap-1 text-red-700" data-earmark="missing">
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: MISSING_HUE }} />
            חסר <bdi className="tabular font-medium">{shekels(missing)}</bdi>
          </li>
        )}
      </ul>
    </div>
  );
}
