export interface FormatSpec {
  format?: "number" | "percent" | "currency";
  currency?: string;
  decimals?: number;
  locale?: string;
}

export interface Formatter {
  full(value: number): string;
  axis(ticks: number[]): string[];
}

export function parseFormat({ format, currency, decimals, locale }: FormatSpec): FormatSpec {
  return { format, currency, decimals, locale };
}

export function formatter({ format = "number", currency, decimals, locale }: FormatSpec): Formatter {
  const style = format === "number" ? "decimal" : format;
  const fraction = { number: 2, percent: 1, currency: undefined }[format];
  const full = new Intl.NumberFormat(locale, {
    style,
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals ?? fraction,
  });
  const axis = (ticks: number[], digits = 0): string[] => {
    const compact = new Intl.NumberFormat(locale, {
      style,
      currency,
      maximumFractionDigits: digits,
      ...(format === "percent" ? {} : { notation: "compact" }),
    });
    const labels = ticks.map((tick) => compact.format(tick));
    return new Set(labels).size === labels.length || digits === 20 ? labels : axis(ticks, digits + 1);
  };
  return { full: (value) => full.format(value), axis: (ticks) => axis(ticks) };
}
