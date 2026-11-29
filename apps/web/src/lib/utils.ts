import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { CURRENCY } from "@/lib/constants";

const VI_NUMBER_FORMATTER = new Intl.NumberFormat("vi-VN");

/** Merge Tailwind utility class names cleanly without conflicts. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Format an integer VND currency amount using vi-VN grouping separators. */
export function formatVnd(
  amount: number,
  options: { withUnit?: boolean } = {}
): string {
  const { withUnit = true } = options;
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  const formatted = VI_NUMBER_FORMATTER.format(safe);
  return withUnit ? `${formatted} ${CURRENCY}` : formatted;
}

/** Format mechanical dimensions in millimeters for variant chips and inspection tags. */
export function formatDimensionsMm(
  lengthMm: number | null | undefined,
  widthMm: number | null | undefined,
  diameterMm?: number | null | undefined
): string | null {
  const hasLen = typeof lengthMm === "number" && Number.isFinite(lengthMm) && lengthMm > 0;
  const hasWidth = typeof widthMm === "number" && Number.isFinite(widthMm) && widthMm > 0;
  const hasDiam =
    typeof diameterMm === "number" && Number.isFinite(diameterMm) && diameterMm > 0;

  if (hasLen && hasWidth) {
    return `${roundDim(lengthMm)} × ${roundDim(widthMm)} mm`;
  }
  if (hasDiam && hasLen) {
    return `Ø${roundDim(diameterMm)} × ${roundDim(lengthMm)} mm`;
  }
  if (hasLen) {
    return `L${roundDim(lengthMm)} mm`;
  }
  if (hasDiam) {
    return `Ø${roundDim(diameterMm)} mm`;
  }
  if (hasWidth) {
    return `W${roundDim(widthMm)} mm`;
  }
  return null;
}

function roundDim(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
