import { type Money, format, ratio } from "@/domain/money/money";

import { SLICE_HUES } from "./palette";

/**
 * One of the three פילוחים: a ring of the whole and the list that names it.
 *
 * The ring answers "how is it split" at a glance; the list beside it carries
 * every name, figure and share, so nothing is read off a colour alone. Three
 * slices at most, each in its own hue for good — a slice that drops to nothing
 * (פנסיוני, with פנסיוני left out) leaves its neighbours their colours rather
 * than repainting them.
 */
export interface RingSlice {
  readonly key: string;
  readonly label: string;
  /** In shekels — the figure the slice is drawn from. */
  readonly amount: Money;
  /** The same figure in its own currency, when that is not shekels. */
  readonly native: Money | null;
}

const RADIUS = 38;
const THICKNESS = 12;
const SIZE = (RADIUS + THICKNESS / 2 + 2) * 2;
/** Degrees of surface left between two slices, so adjacent fills never touch. */
const GAP = 2.4;

function point(centre: number, radius: number, degrees: number): string {
  const radians = (degrees * Math.PI) / 180;
  return `${centre + radius * Math.cos(radians)} ${centre + radius * Math.sin(radians)}`;
}

function arc(centre: number, radius: number, from: number, to: number): string {
  const large = to - from > 180 ? 1 : 0;
  return `M ${point(centre, radius, from)} A ${radius} ${radius} 0 ${large} 1 ${point(centre, radius, to)}`;
}

function percent(value: number | null): string {
  return value === null ? "" : `${Math.round(value * 100)}%`;
}

export function BreakdownRing({
  title,
  total,
  slices,
  testId,
  className,
}: {
  className?: string;
  title: string;
  total: Money;
  slices: readonly RingSlice[];
  testId?: string;
}) {
  const centre = SIZE / 2;
  const shares = slices.map((slice) => {
    const share = ratio(slice.amount, total);
    return share === null || share <= 0 ? 0 : share;
  });
  const drawn = shares.filter((share) => share > 0).length;
  let turned = -90;

  return (
    <div className={className} data-testid={testId}>
      <h3 className="text-[13px] font-medium text-stone-500">{title}</h3>
      <div className="mt-3 flex items-center gap-3">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="h-20 w-20 shrink-0"
          role="img"
          aria-label={`${title}. הפירוט ברשימה שלצד התרשים.`}
        >
          <circle cx={centre} cy={centre} r={RADIUS} fill="none" stroke="var(--color-sunken)" strokeWidth={THICKNESS} />
          {slices.map((slice, index) => {
            const share = shares[index] ?? 0;
            const sweep = share * 360;
            const from = turned;
            turned += sweep;
            if (share <= 0) return null;
            if (drawn === 1) {
              return (
                <circle
                  key={slice.key}
                  cx={centre}
                  cy={centre}
                  r={RADIUS}
                  fill="none"
                  stroke={SLICE_HUES[index]}
                  strokeWidth={THICKNESS}
                >
                  <title>{`${slice.label}: 100%`}</title>
                </circle>
              );
            }
            const length = Math.max(0.8, sweep - Math.min(GAP, sweep / 2));
            return (
              <path
                key={slice.key}
                d={arc(centre, RADIUS, from, from + length)}
                fill="none"
                stroke={SLICE_HUES[index]}
                strokeWidth={THICKNESS}
              >
                <title>{`${slice.label}: ${percent(share)}`}</title>
              </path>
            );
          })}
        </svg>

        <table className="w-full min-w-0 text-sm">
          <tbody>
            {slices.map((slice, index) => {
              const empty = (shares[index] ?? 0) <= 0;
              return (
                <tr key={slice.key} className={`align-baseline ${empty ? "text-stone-400" : ""}`}>
                  <th scope="row" className="py-1 text-start font-normal">
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: empty ? "var(--color-line-strong)" : SLICE_HUES[index] }}
                      />
                      <span className={`whitespace-nowrap ${empty ? "" : "text-stone-700"}`}>{slice.label}</span>
                    </span>
                  </th>
                  <td className="py-1 text-end">
                    <bdi className={`tabular whitespace-nowrap ${empty ? "" : "font-medium"}`}>
                      {format(slice.amount, { withMinorUnits: false })}
                    </bdi>
                    {slice.native === null ? null : (
                      <bdi className="tabular block text-xs text-stone-500">
                        {format(slice.native, { withMinorUnits: false })}
                      </bdi>
                    )}
                  </td>
                  <td className="tabular w-10 py-1 text-end text-xs text-stone-500">
                    {empty ? "" : percent(shares[index] ?? null)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
