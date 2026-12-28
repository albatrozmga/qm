import { LitElement, css, html, type TemplateResult } from "lit";
import { copyText, downloadText } from "./ui.ts";

const loadCsv = () => import("papaparse");
let csv: ReturnType<typeof loadCsv> | undefined;

const SORTS = ["ascending", "descending", "none"] as const;
type Sort = (typeof SORTS)[number];

let documentStylesAdded = false;

function addDocumentStyles(): void {
  if (documentStylesAdded || !document.adoptedStyleSheets) return;
  documentStylesAdded = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    qm-table th { cursor: pointer; user-select: none; }
    qm-table th:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
    qm-table th[aria-sort="ascending"]::after { content: " ▲"; font-size: 0.75em; opacity: 0.7; }
    qm-table th[aria-sort="descending"]::after { content: " ▼"; font-size: 0.75em; opacity: 0.7; }
  `);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

const EMPTY_CELLS = new Set(["", "-", "–", "—", "n/a", "n/d", "s/d"]);
const emptyCell = (value: string): boolean => EMPTY_CELLS.has(value.toLowerCase());

const AMOUNT = String.raw`([-−+]?)\s?(?:[A-Z]{0,3}\$|[€£])?\s?([-−+]?)(\d[\d.,]*)\s?%?$`;
const NUMBER = new RegExp(`^${AMOUNT}`);
const FORMULA = new RegExp(String.raw`^(?!${AMOUNT})[=+\-@\t\r]`);

export function columnNumbers(values: string[]): number[] | null {
  const parts = values.map((value) => NUMBER.exec(value));
  if (!parts.length || !parts.every((part) => part !== null)) return null;
  const marked = parts.map((part) => part[3]!).filter((digits) => /[.,]/.test(digits));
  const last = (digits: string) => Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  const fractional = marked.find(
    (digits) =>
      (digits.includes(".") && digits.includes(",")) || digits.length - last(digits) !== 4 || digits.startsWith("0"),
  );
  const sample = fractional ?? marked[0] ?? ".";
  const decimal = (sample[last(sample)] === ",") === Boolean(fractional) ? "," : ".";
  const numbers = parts.map(([, sign, inner, digits]) => {
    const number = Number(digits!.replaceAll(decimal === "," ? "." : ",", "").replace(",", "."));
    return /[-−]/.test(sign! + inner!) ? -number : number;
  });
  return numbers.includes(NaN) ? null : numbers;
}

function cells(row: HTMLTableRowElement): string[] {
  return [...row.cells].map((cell) => (cell.textContent ?? "").trim());
}

function tableRows(table: HTMLTableElement): string[][] {
  return [...table.rows].map(cells);
}

export class TableBlock extends LitElement {
  static styles = css`
    :host {
      display: block;
      min-width: 0;
      position: relative;
    }
    .tools {
      position: absolute;
      top: -10px;
      right: 0;
      display: flex;
      gap: 4px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms;
      z-index: 1;
    }
    :host(:hover) .tools,
    :host(:focus-within) .tools {
      opacity: 1;
      pointer-events: auto;
    }
    @media (hover: none) {
      .tools {
        opacity: 1;
        pointer-events: auto;
      }
    }
    button {
      font: 11px var(--app-font, system-ui);
      color: var(--muted-foreground, #52514e);
      background: var(--card, #fff);
      border: 1px solid var(--border, #e4e3df);
      border-radius: 6px;
      padding: 2px 8px;
      cursor: pointer;
    }
    button.copied > * {
      display: none;
    }
    button.copied::after {
      content: "Copied";
    }
    button:hover {
      color: var(--foreground, #0b0b0b);
    }
  `;

  source = "";
  private sortColumn = -1;
  private sort: Sort = "none";
  private observer?: MutationObserver;

  connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener("click", this.onClick);
    this.addEventListener("keydown", this.onKeydown);
    addDocumentStyles();
    csv ??= loadCsv();
    this.observer = new window.MutationObserver(() => {
      this.sortColumn = -1;
      this.sort = "none";
      this.prepare();
    });
    this.observer.observe(this, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["tabindex", "aria-sort"],
    });
    this.prepare();
  }

  disconnectedCallback(): void {
    this.removeEventListener("click", this.onClick);
    this.removeEventListener("keydown", this.onKeydown);
    this.observer?.disconnect();
    super.disconnectedCallback();
  }

  private prepare(): void {
    for (const header of this.headers()) {
      header.tabIndex = 0;
      header.setAttribute("aria-sort", "none");
    }
    this.observer?.takeRecords();
  }

  protected render(): TemplateResult {
    return html`<div class="tools">
        <button
          type="button"
          @click=${(event: Event) => void this.copy(event.currentTarget as HTMLButtonElement)}
          title="Copy as tab-separated text for spreadsheets"
        >
          <span>Copy</span>
        </button>
        <button type="button" @click=${() => void this.download()} title="Download as CSV">CSV</button>
      </div>
      <slot></slot>`;
  }

  private table(): HTMLTableElement | null {
    return this.querySelector("table");
  }

  private headers(): HTMLTableCellElement[] {
    const head = this.table()?.tHead?.rows[0];
    return head ? [...head.cells] : [];
  }

  private onClick = (event: Event): void => {
    const header = (event.target as Element | null)?.closest?.("th");
    if (!header || !this.headers().includes(header as HTMLTableCellElement)) return;
    this.sortBy(this.headers().indexOf(header as HTMLTableCellElement));
  };

  private onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const header = (event.target as Element | null)?.closest?.("th");
    if (!header || !this.headers().includes(header as HTMLTableCellElement)) return;
    event.preventDefault();
    this.sortBy(this.headers().indexOf(header as HTMLTableCellElement));
  };

  sortBy(column: number): void {
    const body = this.table()?.tBodies[0];
    if (!body) return;
    const rows = [...body.rows];
    rows.forEach((row, index) => (row.dataset.order ??= String(index)));
    this.sort = column === this.sortColumn ? SORTS[(SORTS.indexOf(this.sort) + 1) % SORTS.length]! : "ascending";
    this.sortColumn = column;
    this.headers().forEach((header, index) => header.setAttribute("aria-sort", index === column ? this.sort : "none"));
    const key = (row: HTMLTableRowElement) => (row.cells[column]?.textContent ?? "").trim();
    const filled = rows.filter((row) => !emptyCell(key(row)));
    const numbers = columnNumbers(filled.map(key));
    const rank = new Map(numbers?.map((number, i) => [filled[i]!, number]));
    const direction = this.sort === "descending" ? -1 : 1;
    rows.sort((a, b) => {
      if (this.sort === "none") return Number(a.dataset.order) - Number(b.dataset.order);
      if (numbers) return direction * ((rank.get(a) ?? -Infinity) - (rank.get(b) ?? -Infinity) || 0);
      return direction * key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: "base" });
    });
    body.append(...rows);
    this.observer?.takeRecords();
  }

  async delimited(delimiter: string): Promise<string> {
    const { default: Papa } = await csv!;
    return Papa.unparse(tableRows(this.table()!), { delimiter, escapeFormulae: FORMULA });
  }

  private async copy(button: HTMLButtonElement): Promise<void> {
    await copyText(await this.delimited("\t"), button);
  }

  private async download(): Promise<void> {
    const decimalComma = (1.5).toLocaleString().includes(",");
    downloadText("table.csv", `\uFEFF${await this.delimited(decimalComma ? ";" : ",")}`, "text/csv;charset=utf-8");
  }
}

if (!customElements.get("qm-table")) customElements.define("qm-table", TableBlock);
