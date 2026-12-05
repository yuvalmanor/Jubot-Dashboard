import { type Currency } from "@/domain/money/money";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/domain/where-is-the-money/account";

/**
 * מיפוי's own colours, and nowhere else's.
 *
 * Three hues, the first three of the מאזן's validated ring palette, which clear
 * the colour-blindness gates as an adjacent sequence. Each ring paints its
 * slices in this order, and an Asset Class keeps its hue off the ring too: the
 * tag on a line is the same colour as its slice in "לפי אפיק", so "the green
 * rows" and "the green slice" are one sentence.
 *
 * A tag's text is never the hue itself — it is a dark ink of the same family on
 * a pale tint of it, dark enough to read at small size.
 */
export const SLICE_HUES = ["#2a78d6", "#eb6834", "#1baf7a"] as const;

const ASSET_CLASS_TONES: Record<AssetClass, { readonly tint: string; readonly ink: string }> = {
  cash: { tint: "#e3edfa", ink: "#1d5499" },
  capital_market: { tint: "#fce9df", ink: "#9a3f16" },
  real_estate: { tint: "#dcf4ea", ink: "#0c6b48" },
};

export function AssetClassTag({ assetClass }: { assetClass: AssetClass }) {
  const tone = ASSET_CLASS_TONES[assetClass];
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-px text-[11px] font-medium leading-[18px]"
      style={{ backgroundColor: tone.tint, color: tone.ink }}
    >
      {ASSET_CLASS_LABELS[assetClass]}
    </span>
  );
}

export function CurrencyTag({ currency }: { currency: Currency }) {
  return (
    <span className="inline-flex items-center rounded-full bg-sunken px-1.5 py-px text-[11px] font-medium leading-[18px] text-stone-600">
      {currency === "ILS" ? "₪" : "$"}
    </span>
  );
}
