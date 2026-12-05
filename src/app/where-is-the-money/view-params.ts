import type { Route } from "next";

import { type Currency, isCurrency } from "@/domain/money/money";
import { type AssetClass, isAssetClass } from "@/domain/where-is-the-money/account";

/**
 * How מיפוי is being read — with or without פנסיוני, which lines, in what order.
 *
 * All of it lives in the address, like every other choice in this application:
 * a reading can be linked to, the back button undoes it, and changing it is a
 * link rather than client state. Each link carries every other choice with it,
 * so flipping one never quietly resets another.
 */

export type MapSort = "default" | "amount" | "class";

export interface MapViewParams {
  /** פנסיוני counted in the breakdowns and listed among the sections. */
  readonly withPension: boolean;
  /** Only lines held in this currency, or every line. */
  readonly currency: Currency | null;
  /** Only lines of this Asset Class, or every line. */
  readonly assetClass: AssetClass | null;
  readonly sort: MapSort;
  /** The תשואה dates, carried untouched so a filter does not close the reading. */
  readonly from: string | null;
  readonly to: string | null;
}

type Raw = string | string[] | undefined;

function first(value: Raw): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isSort(value: unknown): value is MapSort {
  return value === "default" || value === "amount" || value === "class";
}

export function readViewParams(params: {
  pension?: Raw;
  cur?: Raw;
  ac?: Raw;
  sort?: Raw;
  from?: Raw;
  to?: Raw;
}): MapViewParams {
  const currency = first(params.cur);
  const assetClass = first(params.ac);
  const sort = first(params.sort);
  return {
    withPension: first(params.pension) !== "0",
    currency: isCurrency(currency) ? currency : null,
    assetClass: isAssetClass(assetClass) ? assetClass : null,
    sort: isSort(sort) ? sort : "default",
    from: first(params.from) ?? null,
    to: first(params.to) ?? null,
  };
}

/** Whether any line is being left out of the account sections. */
export function isFiltered(view: MapViewParams): boolean {
  return view.currency !== null || view.assetClass !== null;
}

/** The choices that are not their default, as query fields. */
export function viewFields(view: MapViewParams): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!view.withPension) fields.pension = "0";
  if (view.currency !== null) fields.cur = view.currency;
  if (view.assetClass !== null) fields.ac = view.assetClass;
  if (view.sort !== "default") fields.sort = view.sort;
  if (view.from !== null) fields.from = view.from;
  if (view.to !== null) fields.to = view.to;
  return fields;
}

const PAGE = "/where-is-the-money";

/** The page read with one or more choices changed and every other kept. */
export function viewHref(view: MapViewParams, change: Partial<MapViewParams>, hash?: string): Route {
  const search = new URLSearchParams(viewFields({ ...view, ...change })).toString();
  return `${PAGE}${search.length === 0 ? "" : `?${search}`}${hash === undefined ? "" : `#${hash}`}` as Route;
}
