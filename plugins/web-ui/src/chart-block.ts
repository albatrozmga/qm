import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { scaleBand, scaleLinear, type ScaleBand, type ScaleLinear } from "d3-scale";
import { arc, area, line, pie, stack, stackOffsetDiverging, stackOffsetNone, type PieArcDatum } from "d3-shape";
import { formatter, parseFormat, type FormatSpec, type Formatter } from "./viz-format.ts";

type ChartType = "bar" | "line" | "area" | "pie" | "donut";

interface Series {
  name: string;
  values: Array<number | null>;
}

interface Span {
  from: number;
  to: number;
}

interface ChartSpec extends FormatSpec {
  type: ChartType;
  title?: string;
  subtitle?: string;
  source?: string;
  x: string[];
  series: Series[];
  stacked?: boolean;
  horizontal?: boolean;
}

const TYPES: readonly ChartType[] = ["bar", "line", "area", "pie", "donut"];
const PALETTE_SIZE = 8;
const DEFAULT_WIDTH = 640;
const PLOT_HEIGHT = 270;
const CHAR_WIDTH = 6.5;
const PIE_SIZE = 240;

const color = (index: number): string => `var(--s${(index % PALETTE_SIZE) + 1})`;
const isRound = (type: ChartType): boolean => type === "pie" || type === "donut";
const clip = (label: string, length: number): string =>
  label.length > length ? `${label.slice(0, length - 1)}…` : label;

function parseChart(source: string): ChartSpec {
  const raw = JSON.parse(source) as Record<string, unknown>;
  const type = raw.type as ChartType;
  if (!TYPES.includes(type)) throw new Error(`"type" must be one of ${TYPES.join(", ")}.`);
  if (!Array.isArray(raw.x) || raw.x.length === 0) throw new Error(`"x" must list at least one label.`);
  const x = raw.x.map(String);
  if (!Array.isArray(raw.series) || raw.series.length === 0) throw new Error(`"series" must hold at least one series.`);
  const series = raw.series.map(({ name, values }: { name?: unknown; values?: unknown }, index): Series => {
    if (!Array.isArray(values) || values.length !== x.length)
      throw new Error(`Series ${index + 1} needs exactly one value per "x" label.`);
    if (values.some((value) => value !== null && !Number.isFinite(value)))
      throw new Error(`Series ${index + 1} has a value that is not a number.`);
    return { name: String(name ?? `Series ${index + 1}`), values };
  });
  if (isRound(type)) {
    if (series.length !== 1) throw new Error("A pie or donut chart takes exactly one series.");
    if (series[0]!.values.some((value) => (value ?? 0) < 0))
      throw new Error("A pie or donut chart cannot show negative values.");
  }
  return {
    ...parseFormat(raw),
    type,
    x,
    series,
    stacked: raw.stacked === true,
    horizontal: raw.horizontal === true && type === "bar",
    ...(raw.title ? { title: String(raw.title) } : {}),
    ...(raw.subtitle ? { subtitle: String(raw.subtitle) } : {}),
    ...(raw.source ? { source: String(raw.source) } : {}),
  };
}

function seriesSpans(spec: ChartSpec): Array<Array<Span | null>> {
  const layers =
    spec.stacked && spec.type !== "line"
      ? stack<number, number>()
          .keys(spec.series.keys())
          .value((i, s) => spec.series[s]!.values[i] ?? 0)
          .offset(spec.type === "bar" ? stackOffsetDiverging : stackOffsetNone)(spec.x.keys())
      : null;
  return spec.series.map((series, s) =>
    series.values.map((value, i) => {
      if (value === null) return null;
      if (!layers) return { from: 0, to: value };
      const [start, end] = layers[s]![i]!;
      return spec.type === "bar" && value < 0 ? { from: end, to: start } : { from: start, to: end };
    }),
  );
}

function barPath({ from, to }: Span, across: number, thickness: number, rounded: boolean, horizontal: boolean): string {
  const r = rounded ? Math.min(4, Math.abs(to - from), thickness / 2) : 0;
  const shoulder = to - Math.sign(to - from) * r;
  const far = across + thickness;
  const p = (along: number, side: number) => (horizontal ? `${along},${side}` : `${side},${along}`);
  return `M${p(from, across)}L${p(shoulder, across)}Q${p(to, across)} ${p(to, across + r)}L${p(to, far - r)}Q${p(to, far)} ${p(shoulder, far)}L${p(from, far)}Z`;
}

export class ChartBlock extends LitElement {
  static properties = {
    code: {},
    pending: { type: Boolean, reflect: true },
    hover: { state: true },
    width: { state: true },
  };

  declare code: string;
  declare pending: boolean;
  declare private hover: number;
  declare private width: number;
  private themeObserver?: MutationObserver;
  private resizeObserver?: ResizeObserver;

  static styles = css`
    :host {
      display: block;
      min-width: 0;
      margin: 1em 0;
      position: relative;
      --surface: var(--background, #fcfcfb);
      --ink: var(--foreground, #0b0b0b);
      --ink-muted: var(--muted-foreground, #52514e);
      --rule: var(--border, #e4e3df);
      --s1: #2a78d6;
      --s2: #eb6834;
      --s3: #1baf7a;
      --s4: #eda100;
      --s5: #e87ba4;
      --s6: #008300;
      --s7: #6250d6;
      --s8: #e34948;
    }
    :host([dark]) {
      --s1: #3987e5;
      --s2: #d95926;
      --s3: #199e70;
      --s4: #c98500;
      --s5: #d55181;
      --s6: #008300;
      --s7: #9085e9;
      --s8: #e66767;
    }
    figure {
      margin: 0;
      padding: 12px 0 4px;
      font-family: var(--app-font, system-ui);
      font-size: max(
        min(12px, calc(var(--chat-font-size) - 2px)),
        calc((var(--chat-font-size) - 2px) * var(--text-scale))
      );
      color: var(--ink);
    }
    .title {
      font-weight: 600;
      font-size: 1.08em;
    }
    .subtitle,
    .source,
    summary,
    .status {
      color: var(--ink-muted);
      font-size: 0.92em;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 14px;
      margin: 8px 0 4px;
      font-size: 0.92em;
      color: var(--ink-muted);
    }
    .legend span,
    .tip-row {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .swatch {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      flex: none;
    }
    .plot {
      position: relative;
    }
    svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
    }
    .grid {
      stroke: var(--rule);
      stroke-width: 1;
    }
    .axis-label {
      fill: var(--ink-muted);
      font-size: 11px;
    }
    .mark {
      transition: opacity 120ms;
    }
    .dim .mark:not(.on) {
      opacity: 0.4;
    }
    .tip {
      position: absolute;
      top: 4px;
      pointer-events: none;
      background: var(--card, var(--surface));
      color: var(--ink);
      border: 1px solid var(--rule);
      border-radius: 8px;
      padding: 6px 9px;
      font-size: 0.92em;
      line-height: 1.5;
      white-space: nowrap;
      box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
      z-index: 1;
    }
    .tip-head {
      font-weight: 600;
    }
    .tip-value {
      margin-left: auto;
      padding-left: 12px;
      font-variant-numeric: tabular-nums;
    }
    details {
      margin-top: 6px;
    }
    summary {
      cursor: pointer;
    }
    table {
      border-collapse: collapse;
      font-size: 0.92em;
      margin-top: 6px;
      font-variant-numeric: tabular-nums;
    }
    th,
    td {
      text-align: left;
      padding: 3px 10px 3px 0;
      border-bottom: 1px solid var(--rule);
    }
    td.num {
      text-align: right;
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
    this.hover = -1;
    this.width = DEFAULT_WIDTH;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.toggleAttribute("dark", document.documentElement.classList.contains("dark"));
    this.themeObserver = new window.MutationObserver(() =>
      this.toggleAttribute("dark", document.documentElement.classList.contains("dark")),
    );
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(([entry]) => {
        const measured = Math.round(entry?.contentRect.width ?? 0);
        if (measured > 0) this.width = measured;
      });
      this.resizeObserver.observe(this);
    }
  }

  disconnectedCallback(): void {
    this.themeObserver?.disconnect();
    this.resizeObserver?.disconnect();
    super.disconnectedCallback();
  }

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("code")) this.hover = -1;
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("code") || changed.has("pending"))
      this.dispatchEvent(new window.Event("qm-content-updated", { bubbles: true, composed: true }));
  }

  protected render(): TemplateResult {
    if (this.pending) return html`<p class="status" role="status">Chart will render when the reply finishes.</p>`;
    let spec: ChartSpec;
    let format: Formatter;
    try {
      spec = parseChart(this.code);
      format = formatter(spec);
    } catch (error) {
      return html`<p class="status" role="status">
          Unable to render this chart: ${error instanceof Error ? error.message : "invalid spec"}
        </p>
        <details open>
          <summary>Source</summary>
          <pre><code>${this.code}</code></pre>
        </details>`;
    }
    let legend: string[] = [];
    if (isRound(spec.type)) legend = spec.x;
    else if (spec.series.length > 1) legend = spec.series.map((series) => series.name);
    return html`<figure aria-label=${spec.title ?? "Chart"}>
      ${spec.title ? html`<div class="title">${spec.title}</div>` : nothing}
      ${spec.subtitle ? html`<div class="subtitle">${spec.subtitle}</div>` : nothing}
      ${
        legend.length
          ? html`<div class="legend">
              ${legend.map(
                (label, i) => html`<span><i class="swatch" style="background:${color(i)}"></i>${label}</span>`,
              )}
            </div>`
          : nothing
      }
      <div class="plot ${this.hover >= 0 ? "dim" : ""}" @pointerleave=${() => (this.hover = -1)}>
        ${isRound(spec.type) ? this.round(spec, format) : this.cartesian(spec, format)} ${this.tooltip(spec, format)}
      </div>
      ${spec.source ? html`<div class="source">${spec.source}</div>` : nothing}
      <details>
        <summary>Data</summary>
        ${this.table(spec, format)}
      </details>
    </figure>`;
  }

  private cartesian(spec: ChartSpec, format: Formatter): TemplateResult {
    const { width } = this;
    const { horizontal = false } = spec;
    const spans = seriesSpans(spec);
    const drawn = spans.flat().filter((span) => span !== null);
    const reach = drawn.flatMap((span) => (spec.type === "line" ? [span.to] : [span.from, span.to]));
    const value = scaleLinear()
      .domain([Math.min(...reach), Math.max(...reach)])
      .nice(5);
    const ticks = value.ticks(5);
    const tickLabels = ticks.map(format.axis);
    const groups = spec.stacked ? 1 : spec.series.length;
    const textWidth = (labels: string[]) => Math.max(...labels.map((label) => label.length)) * CHAR_WIDTH + 12;
    const left = horizontal ? Math.min(width * 0.4, textWidth(spec.x)) : textWidth(tickLabels);
    const right = width - (horizontal ? 36 : 8);
    const top = horizontal ? 0 : 10;
    const bottom = horizontal ? spec.x.length * Math.max(24, groups * 14 + 10) : PLOT_HEIGHT;
    const height = bottom + 26;
    value.range(horizontal ? [left, right] : [bottom, top]);
    const slot = scaleBand<number>()
      .domain(spec.x.keys())
      .range(horizontal ? [top, bottom] : [left, right]);
    const step = slot.bandwidth();
    const middle = (i: number) => slot(i)! + step / 2;
    const every = horizontal ? 1 : Math.ceil(64 / step);
    return html`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label=${this.summary(spec, format)}>
      ${ticks.map((tick, i) =>
        horizontal
          ? svg`<line class="grid" x1=${value(tick)} x2=${value(tick)} y1=${top} y2=${bottom}></line>
            <text class="axis-label" x=${value(tick)} y=${bottom + 18} text-anchor="middle">${tickLabels[i]}</text>`
          : svg`<line class="grid" x1=${left} x2=${right} y1=${value(tick)} y2=${value(tick)}></line>
            <text class="axis-label" x=${left - 8} y=${value(tick) + 4} text-anchor="end">${tickLabels[i]}</text>`,
      )}
      ${spec.type === "bar" ? this.bars(spans, spec, value, slot, groups) : this.lines(spans, spec, value, middle)}
      ${spec.x.map((label, i) => {
        if (i % every) return nothing;
        return horizontal
          ? svg`<text class="axis-label" x=${left - 8} y=${middle(i) + 4} text-anchor="end">${clip(label, Math.floor(left / CHAR_WIDTH))}</text>`
          : svg`<text class="axis-label" x=${middle(i)} y=${bottom + 17} text-anchor="middle">${clip(label, Math.floor((step * every) / CHAR_WIDTH))}</text>`;
      })}
      ${spec.x.map((_, i) =>
        horizontal
          ? svg`<rect x="0" y=${slot(i)!} width=${width} height=${step} fill="transparent" @pointerenter=${() => (this.hover = i)}></rect>`
          : svg`<rect x=${slot(i)!} y=${top} width=${step} height=${bottom - top} fill="transparent" @pointerenter=${() => (this.hover = i)}></rect>`,
      )}
    </svg>`;
  }

  private bars(
    spans: Array<Array<Span | null>>,
    spec: ChartSpec,
    value: (v: number) => number,
    slot: ScaleBand<number>,
    groups: number,
  ): TemplateResult[] {
    const breadth = Math.min(slot.bandwidth() * 0.72, groups * 40);
    const group = scaleBand<number>()
      .domain(Array.from({ length: groups }, (_, g) => g))
      .range([(slot.bandwidth() - breadth) / 2, (slot.bandwidth() + breadth) / 2])
      .paddingInner(0.08);
    return spans.flatMap((row, s) =>
      row.flatMap((span, i) => {
        if (!span) return [];
        const outermost = spans.every(
          (other) =>
            !other[i] || Math.sign(other[i].to) !== Math.sign(span.to) || Math.abs(other[i].to) <= Math.abs(span.to),
        );
        const path = barPath(
          { from: value(span.from), to: value(span.to) },
          slot(i)! + group(spec.stacked ? 0 : s)!,
          group.bandwidth(),
          !spec.stacked || outermost,
          spec.horizontal === true,
        );
        return [
          svg`<path class="mark ${this.hover === i ? "on" : ""}" d=${path} fill=${color(s)} stroke="var(--surface)"></path>`,
        ];
      }),
    );
  }

  private lines(
    spans: Array<Array<Span | null>>,
    spec: ChartSpec,
    value: ScaleLinear<number, number>,
    middle: (i: number) => number,
  ): TemplateResult[] {
    const everyPoint = spec.x.length <= 24;
    const [low] = value.domain() as [number, number];
    const x = (_: Span | null, i: number) => middle(i);
    const y = (span: Span | null) => value(span!.to);
    const present = (span: Span | null) => span !== null;
    const outline = line<Span | null>().defined(present).x(x).y(y);
    const fill = area<Span | null>()
      .defined(present)
      .x(x)
      .y0((span) => value(Math.max(low, span!.from)))
      .y1(y);
    const [top, bottom] = [value.range()[1]!, value.range()[0]!];
    const guide =
      this.hover < 0
        ? []
        : [
            svg`<line x1=${middle(this.hover)} x2=${middle(this.hover)} y1=${top} y2=${bottom} stroke="var(--ink-muted)" stroke-dasharray="3 3"></line>`,
          ];
    return [
      ...guide,
      ...spans.map(
        (row, s) => svg`
          ${spec.type === "area" ? svg`<path d=${fill(row)!} fill=${color(s)} fill-opacity="0.16"></path>` : nothing}
          <path d=${outline(row)!} fill="none" stroke=${color(s)} stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>
          ${row.map((span, i) =>
            span && (everyPoint || i === this.hover)
              ? svg`<circle cx=${middle(i)} cy=${y(span)} r=${this.hover === i ? 5 : 4} fill=${color(s)} stroke="var(--surface)" stroke-width="2"></circle>`
              : nothing,
          )}`,
      ),
    ];
  }

  private round(spec: ChartSpec, format: Formatter): TemplateResult {
    const values = spec.series[0]!.values.map((value) => value ?? 0);
    const total = values.reduce((sum, value) => sum + value, 0);
    if (total === 0) return html`<p class="status" role="status">Nothing to draw: every value is zero.</p>`;
    const outer = PIE_SIZE / 2 - 4;
    const slice = arc<PieArcDatum<number>>()
      .innerRadius(spec.type === "donut" ? outer * 0.6 : 0)
      .outerRadius(({ index }) => (this.hover === index ? outer + 3 : outer));
    return html`<svg
      viewBox="${-PIE_SIZE / 2} ${-PIE_SIZE / 2} ${PIE_SIZE} ${PIE_SIZE}"
      style="max-width:${PIE_SIZE}px;margin:auto"
      role="img"
      aria-label=${this.summary(spec, format)}
    >
      ${pie<number>()
        .sort(null)(values)
        .map((datum, i) =>
          datum.value === 0
            ? nothing
            : svg`<path class="mark ${this.hover === i ? "on" : ""}" d=${slice({ ...datum, index: i })!}
          fill=${color(i)} stroke="var(--surface)" stroke-width="2" @pointerenter=${() => (this.hover = i)}></path>`,
        )}
      ${
        spec.type === "donut"
          ? svg`<text y="5" text-anchor="middle" style="font-size:15px;font-weight:600;fill:var(--ink)">${format.full(total)}</text>`
          : nothing
      }
    </svg>`;
  }

  private tooltip(spec: ChartSpec, format: Formatter): TemplateResult | typeof nothing {
    const i = this.hover;
    if (i < 0 || i >= spec.x.length) return nothing;
    if (isRound(spec.type)) {
      const values = spec.series[0]!.values.map((value) => value ?? 0);
      const total = values.reduce((sum, value) => sum + value, 0) || 1;
      return html`<div class="tip" style="left:50%;transform:translateX(-50%)">
        <div class="tip-row">
          <i class="swatch" style="background:${color(i)}"></i>
          <span class="tip-head">${spec.x[i]}</span>
          <span class="tip-value"
            >${format.full(values[i]!)} ·
            ${formatter({ ...spec, format: "percent", decimals: undefined }).full(values[i]! / total)}</span
          >
        </div>
      </div>`;
    }
    const { horizontal } = spec;
    const position = horizontal ? 50 : ((i + 0.5) / spec.x.length) * 100;
    let offset = position > 50 ? "translateX(calc(-100% - 16px))" : "translateX(16px)";
    if (horizontal) offset = "translateX(-50%)";
    const top = horizontal ? `top:${Math.min(70, ((i + 1) / spec.x.length) * 100)}%;` : "";
    return html`<div class="tip" style="left:${position}%;${top}transform:${offset}">
      <div class="tip-head">${spec.x[i]}</div>
      ${spec.series.map(
        (series, s) =>
          html`<div class="tip-row" style="display:flex">
            <i class="swatch" style="background:${color(s)}"></i>${series.name}
            <span class="tip-value">${series.values[i] === null ? "—" : format.full(series.values[i]!)}</span>
          </div>`,
      )}
      ${
        spec.stacked && spec.series.length > 1
          ? html`<div class="tip-row" style="display:flex">
              Total<span class="tip-value"
                >${format.full(spec.series.reduce((sum, series) => sum + (series.values[i] ?? 0), 0))}</span
              >
            </div>`
          : nothing
      }
    </div>`;
  }

  private table(spec: ChartSpec, format: Formatter): TemplateResult {
    return html`<table>
      <thead>
        <tr>
          <th></th>
          ${spec.series.map((series) => html`<th>${series.name}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${spec.x.map(
          (label, i) =>
            html`<tr>
              <th scope="row">${label}</th>
              ${spec.series.map(
                (series) =>
                  html`<td class="num">${series.values[i] === null ? "—" : format.full(series.values[i]!)}</td>`,
              )}
            </tr>`,
        )}
      </tbody>
    </table>`;
  }

  private summary(spec: ChartSpec, format: Formatter): string {
    const series = spec.series
      .map(
        (entry) =>
          `${entry.name}: ${entry.values
            .map((value, i) => `${spec.x[i]} ${value === null ? "—" : format.full(value)}`)
            .join(", ")}`,
      )
      .join("; ");
    return `${spec.title ?? "Chart"}. ${series}`;
  }
}

if (!customElements.get("qm-chart")) customElements.define("qm-chart", ChartBlock);
