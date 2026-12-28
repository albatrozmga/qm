export interface FormatSpec {
  format?: "number" | "percent" | "currency";
  currency?: string;
  decimals?: number;
  locale?: string;
}

export interface Formatter {
  full(value: number): string;
  axis(tick: number): string;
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
  const axis = new Intl.NumberFormat(locale, {
    style,
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 20,
    ...(format === "percent" ? {} : { notation: "compact" }),
  });
  return { full: (value) => full.format(value), axis: (tick) => axis.format(tick) };
}
