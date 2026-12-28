import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { formatter, type FormatSpec } from "./viz-format.ts";

interface KpiItem extends FormatSpec {
  label: string;
  value: number | string;
  delta?: number;
  deltaFormat?: FormatSpec["format"];
  deltaLabel?: string;
  goodWhen?: "up" | "down";
}

const DIRECTIONS = ["down", "flat", "up"] as const;
const ARROWS = { up: "▲", down: "▼", flat: "■" } as const;
const MEANINGS = { good: "favorable", bad: "unfavorable", "": "unchanged" } as const;

function parseKpis(source: string): KpiItem[] {
  const { items, ...shared } = JSON.parse(source) as { items?: unknown };
  if (!Array.isArray(items) || items.length === 0) throw new Error(`"items" must list at least one indicator.`);
  return items.map((entry: Record<string, unknown>, index) => {
    const item = { ...shared, ...entry } as Partial<KpiItem>;
    const { label, value, delta } = item;
    if (!label) throw new Error(`Indicator ${index + 1} needs a "label".`);
    if (typeof value !== "string" && !Number.isFinite(value))
      throw new Error(`Indicator ${index + 1} needs a numeric or text "value".`);
    if (delta !== undefined && !Number.isFinite(delta))
      throw new Error(`Indicator ${index + 1} has a "delta" that is not a number.`);
    return item as KpiItem;
  });
}

function deltaText(item: KpiItem, delta: number): string {
  const format = formatter({
    ...item,
    format: item.deltaFormat ?? "percent",
    decimals: undefined,
  });
  const magnitude = format.full(Math.abs(delta));
  if (delta > 0) return `+${magnitude}`;
  if (delta < 0) return `−${magnitude}`;
  return magnitude;
}

export class KpiBlock extends LitElement {
  static properties = {
    code: {},
    pending: { type: Boolean, reflect: true },
  };

  declare code: string;
  declare pending: boolean;

  static styles = css`
    :host {
      display: block;
      min-width: 0;
      margin: 1em 0;
      --ink: var(--foreground, #0b0b0b);
      --ink-muted: var(--muted-foreground, #52514e);
      --rule: var(--border, #e4e3df);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      gap: 10px;
    }
    .card {
      border: 1px solid var(--rule);
      border-radius: 10px;
      padding: 12px 14px;
      font-family: var(--app-font, system-ui);
      font-size: max(
        min(12px, calc(var(--chat-font-size) - 2px)),
        calc((var(--chat-font-size) - 2px) * var(--text-scale))
      );
      color: var(--ink);
      min-width: 0;
    }
    .label,
    .status,
    summary {
      color: var(--ink-muted);
      font-size: 0.92em;
    }
    .value {
      font-size: 1.55em;
      font-weight: 600;
      line-height: 1.25;
      margin: 4px 0 2px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow-x: auto;
    }
    .delta {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 0.92em;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .delta.good {
      color: var(--success);
    }
    .delta.bad {
      color: var(--destructive);
    }
    .delta .note {
      font-weight: 400;
      color: var(--ink-muted);
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    pre {
      max-height: 400px;
      overflow: auto;
      font: 0.92em/1.5 monospace;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  `;

  constructor() {
    super();
    this.code = "";
    this.pending = false;
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("code") || changed.has("pending"))
      this.dispatchEvent(new window.Event("qm-content-updated", { bubbles: true, composed: true }));
  }

  protected render(): TemplateResult {
    if (this.pending) return html`<p class="status" role="status">Indicators will render when the reply finishes.</p>`;
    let cards: TemplateResult[];
    try {
      cards = parseKpis(this.code).map((item) => this.card(item));
    } catch (error) {
      return html`<p class="status" role="status">
          Unable to render these indicators: ${error instanceof Error ? error.message : "invalid spec"}
        </p>
        <details open>
          <summary>Source</summary>
          <pre><code>${this.code}</code></pre>
        </details>`;
    }
    return html`<div class="grid">${cards}</div>`;
  }

  private card(item: KpiItem): TemplateResult {
    const value = typeof item.value === "number" ? formatter(item).full(item.value) : item.value;
    let delta: TemplateResult | typeof nothing = nothing;
    if (item.delta !== undefined) {
      const direction = DIRECTIONS[Math.sign(item.delta) + 1]!;
      let tone: "" | "good" | "bad" = "";
      if (direction !== "flat") tone = direction === (item.goodWhen ?? "up") ? "good" : "bad";
      const arrow = ARROWS[direction];
      const meaning = MEANINGS[tone];
      delta = html`<span class="delta ${tone}">
        <span aria-hidden="true">${arrow}</span>${deltaText(item, item.delta)}<span class="sr-only">, ${meaning}</span>
        ${item.deltaLabel ? html`<span class="note">${item.deltaLabel}</span>` : nothing}
      </span>`;
    }
    return html`<div class="card">
      <div class="label">${item.label}</div>
      <div class="value">${value}</div>
      ${delta}
    </div>`;
  }
}

if (!customElements.get("qm-kpi")) customElements.define("qm-kpi", KpiBlock);
