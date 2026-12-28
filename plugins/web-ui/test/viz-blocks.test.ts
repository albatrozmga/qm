import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://localhost" });
for (const key of [
  "localStorage",
  "window",
  "document",
  "customElements",
  "HTMLElement",
  "Element",
  "Node",
  "Document",
  "CSSStyleSheet",
  "ShadowRoot",
] as const) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
}
const { StableMarkdown } = await import("../src/stable-markdown.ts");
const { installMarkdownSanitizer } = await import("../src/markdown-sanitize.ts");
const { columnNumbers } = await import("../src/table-block.ts");
installMarkdownSanitizer();

async function mount(content: string, streaming = false): Promise<InstanceType<typeof StableMarkdown>> {
  const block = new StableMarkdown();
  block.isStreaming = streaming;
  document.body.append(block);
  block.content = content;
  await block.updateComplete;
  for (const child of block.querySelectorAll<HTMLElement & { updateComplete?: Promise<unknown> }>(
    "qm-chart, qm-kpi, qm-table",
  ))
    await child.updateComplete;
  return block;
}

const shadow = (element: Element | null): ShadowRoot => {
  assert.ok(element?.shadowRoot, "the component rendered");
  return element.shadowRoot;
};

const fence = (language: string, body: unknown) =>
  `Antes do bloco.\n\n\`\`\`${language}\n${JSON.stringify(body, null, 2)}\n\`\`\`\n\nDepois.`;

const revenue = {
  type: "bar",
  title: "Receita por mês",
  x: ["jul", "ago", "set"],
  series: [
    { name: "Norte", values: [120000, 150000.5, null] },
    { name: "Sul", values: [80000, 95000, 110000] },
  ],
  format: "currency",
  currency: "BRL",
  locale: "pt-BR",
};

test("a chart fence renders an accessible SVG chart with legend and a data table", async () => {
  const block = await mount(fence("chart", revenue));
  const chart = block.querySelector("qm-chart");
  assert.equal(block.querySelectorAll("code-block").length, 0);
  const root = shadow(chart);
  assert.equal(root.querySelector(".title")?.textContent, "Receita por mês");
  assert.equal(root.querySelectorAll(".mark").length, 5, "one bar per non-null value");
  assert.deepEqual(
    [...root.querySelectorAll(".legend span")].map((entry) => entry.textContent?.trim()),
    ["Norte", "Sul"],
  );
  const cells = [...root.querySelectorAll("table td")].map((cell) => cell.textContent?.replace(/\s/g, " "));
  assert.deepEqual(cells, ["R$ 120.000,00", "R$ 80.000,00", "R$ 150.000,50", "R$ 95.000,00", "—", "R$ 110.000,00"]);
  assert.match(root.querySelector("svg")!.getAttribute("aria-label")!, /Norte: jul R\$/);
  block.remove();
});

test("hovering a category shows every series value in a tooltip", async () => {
  const block = await mount(fence("chart", { ...revenue, type: "line" }));
  const chart = block.querySelector("qm-chart") as HTMLElement & { updateComplete: Promise<unknown> };
  const targets = shadow(chart).querySelectorAll("svg rect");
  targets[1]!.dispatchEvent(new window.Event("pointerenter"));
  await chart.updateComplete;
  const tip = shadow(chart).querySelector(".tip")!;
  assert.match(tip.textContent!, /ago/);
  assert.match(tip.textContent!.replace(/\s+/g, " "), /Norte R\$ 150\.000,50/);
  block.remove();
});

test("pie and donut charts take one series and label slices with their share", async () => {
  const block = await mount(
    fence("chart", {
      type: "donut",
      x: ["Norte", "Sul", "Leste"],
      series: [{ name: "Pedidos", values: [50, 30, 20] }],
      locale: "pt-BR",
    }),
  );
  const chart = block.querySelector("qm-chart") as HTMLElement & { updateComplete: Promise<unknown> };
  const slices = shadow(chart).querySelectorAll("path.mark");
  assert.equal(slices.length, 3);
  slices[0]!.dispatchEvent(new window.Event("pointerenter"));
  await chart.updateComplete;
  assert.match(shadow(chart).querySelector(".tip")!.textContent!.replace(/\s+/g, " "), /Norte 50 · 50%/);
  block.remove();
});

test("an invalid chart spec explains the problem and keeps its source visible", async () => {
  const block = await mount(fence("chart", { type: "bar", x: ["a", "b"], series: [{ name: "s", values: [1] }] }));
  const root = shadow(block.querySelector("qm-chart"));
  assert.match(root.querySelector(".status")!.textContent!, /exactly one value per "x" label/);
  assert.match(root.querySelector("pre")!.textContent!, /"values"/);
  block.remove();
});

test("a chart streams as a placeholder and renders once the reply finishes", async () => {
  const block = await mount(fence("chart", revenue), true);
  const chart = block.querySelector("qm-chart") as HTMLElement & { updateComplete: Promise<unknown> };
  assert.ok(chart.hasAttribute("pending"));
  assert.match(shadow(chart).textContent!, /when the reply finishes/);
  block.isStreaming = false;
  await block.updateComplete;
  await chart.updateComplete;
  assert.equal(block.querySelector("qm-chart"), chart);
  assert.ok(shadow(chart).querySelector("svg"));
  block.remove();
});

test("indicator cards format values and color deltas by whether up is good", async () => {
  const block = await mount(
    fence("kpi", {
      locale: "pt-BR",
      currency: "BRL",
      items: [
        { label: "Receita", value: 1234567.89, format: "currency", delta: 0.12, deltaLabel: "vs. set" },
        { label: "Taxa de devolução", value: 0.42, format: "percent", delta: 0.05, goodWhen: "down" },
        { label: "Pedidos", value: 318 },
      ],
    }),
  );
  const root = shadow(block.querySelector("qm-kpi"));
  const values = [...root.querySelectorAll(".value")].map((value) => value.textContent?.replace(/\s/g, " "));
  assert.deepEqual(values, ["R$ 1.234.567,89", "42%", "318"]);
  const deltas = [...root.querySelectorAll(".delta")];
  assert.ok(deltas[0]!.classList.contains("good"));
  assert.match(deltas[0]!.textContent!.replace(/\s+/g, " "), /\+12%, favorable/);
  assert.ok(deltas[1]!.classList.contains("bad"), "a rising return rate is unfavorable");
  block.remove();
});

test("finished markdown tables gain sorting that understands Brazilian numbers", async () => {
  const markdown = "| Loja | Valor |\n|---|---|\n| Alfa | R$ 1.200,00 |\n| Beta | R$ 950,50 |\n| Gama | R$ 12.000,00 |";
  const streaming = await mount(markdown, true);
  assert.equal(streaming.querySelector("qm-table"), null, "tables stay plain while streaming");
  streaming.remove();

  const block = await mount(markdown);
  const wrapper = block.querySelector("qm-table") as HTMLElement & { sortBy(column: number): void };
  assert.ok(wrapper?.querySelector("table"));
  const order = () =>
    [...wrapper.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((row) => row.cells[0]!.textContent);
  wrapper.querySelectorAll("th")[1]!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(order(), ["Beta", "Alfa", "Gama"]);
  assert.equal(wrapper.querySelectorAll("th")[1]!.getAttribute("aria-sort"), "ascending");
  wrapper.sortBy(1);
  assert.deepEqual(order(), ["Gama", "Alfa", "Beta"]);
  wrapper.sortBy(1);
  assert.deepEqual(order(), ["Alfa", "Beta", "Gama"], "a third click restores the original order");
  block.remove();
});

test("a column is numeric only when every cell is a number, in either decimal style", () => {
  assert.deepEqual(columnNumbers(["R$ 1.234.567,89", "-R$ 12,00"]), [1234567.89, -12]);
  assert.deepEqual(columnNumbers(["$1,500", "$20.50"]), [1500, 20.5]);
  assert.deepEqual(columnNumbers(["0.125", "0.5"]), [0.125, 0.5]);
  assert.deepEqual(columnNumbers(["R$ 1.000", "R$ 500"]), [1000, 500]);
  assert.deepEqual(columnNumbers(["$1,000", "$500"]), [1000, 500]);
  assert.deepEqual(columnNumbers(["42,5%", "−3,2%"]), [42.5, -3.2]);
  for (const cell of ["1 MB", "10.0.0.2", "5 Jan", "Q1 2026", "v1.2.3", "10/01/2026", "Alfa"])
    assert.equal(columnNumbers(["3", cell]), null, cell);
});

test("an English money column with a placeholder still sorts numerically", async () => {
  const block = await mount(
    "| Store | Amount |\n|---|---|\n| A | $1,500.00 |\n| B | — |\n| C | $20.50 |\n| D | $300.00 |",
  );
  const wrapper = block.querySelector("qm-table") as HTMLElement & { sortBy(column: number): void };
  wrapper.sortBy(1);
  assert.deepEqual(
    [...wrapper.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((row) => row.cells[0]!.textContent),
    ["B", "C", "D", "A"],
  );
  block.remove();
});

test("a sorted table keeps its order and keyboard access through a re-render", async () => {
  const block = await mount("| Nome | Valor |\n|---|---|\n| Alfa | 3 |\n| Beta | 1 |\n| Gama | 2 |");
  const wrapper = block.querySelector("qm-table") as HTMLElement & { sortBy(column: number): void };
  wrapper.sortBy(1);
  block.isThinking = true;
  await block.updateComplete;
  const current = block.querySelector("qm-table")!;
  assert.deepEqual(
    [...current.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((row) => row.cells[0]!.textContent),
    ["Beta", "Gama", "Alfa"],
  );
  assert.equal(current.querySelectorAll("th")[1]!.getAttribute("aria-sort"), "ascending");
  assert.equal(current.querySelectorAll("th")[0]!.getAttribute("tabindex"), "0");
  block.remove();
});

test("an axis spans its values, and a flat or extreme one still draws", async () => {
  for (const values of [
    [0, 100],
    [5, 5],
    [0.3, 0.30000000000000004],
    [-1.7e308, 0],
  ]) {
    const block = await mount(
      fence("chart", { type: "line", x: ["a", "b"], series: [{ name: "s", values }], locale: "en-US" }),
    );
    const root = shadow(block.querySelector("qm-chart"));
    assert.ok(!/NaN|Infinity/.test(root.querySelector("svg")!.innerHTML), values.join());
    if (values[1] === 100)
      assert.deepEqual(
        [...root.querySelectorAll('.axis-label[text-anchor="end"]')].map((label) => label.textContent),
        ["0", "20", "40", "60", "80", "100"],
      );
    block.remove();
  }
});

test("stacked bars grow away from zero on both sides, upright or horizontal", async () => {
  for (const horizontal of [false, true]) {
    const block = await mount(
      fence("chart", {
        type: "bar",
        stacked: true,
        horizontal,
        x: ["a"],
        series: [3, 2, -4].map((value, index) => ({ name: `s${index}`, values: [value] })),
      }),
    );
    const ends = [...shadow(block.querySelector("qm-chart")).querySelectorAll("path.mark")].map((path) => {
      const points = path
        .getAttribute("d")!
        .match(/-?[\d.]+/g)!
        .map(Number);
      const along = points.filter((_, index) => index % 2 === (horizontal ? 0 : 1));
      return [along[0]!, along.at(-1)!, horizontal ? Math.max(...along) : -Math.min(...along)];
    });
    assert.equal(
      ends[1]![0],
      horizontal ? ends[0]![2] : -ends[0]![2]!,
      "the second segment starts where the first ends",
    );
    assert.equal(ends[2]![0], ends[0]![0], "the negative segment starts at zero");
    block.remove();
  }
});

test("a currency the browser does not know is reported, not drawn as another", async () => {
  const block = await mount(fence("chart", { ...revenue, currency: "reais" }));
  assert.match(shadow(block.querySelector("qm-chart")).querySelector(".status")!.textContent!, /reais/);
  block.remove();
});

test("a pie draws every slice, past the palette too, and explains an all-zero total", async () => {
  const pie = (values: number[]) =>
    mount(fence("chart", { type: "pie", x: values.map((_, i) => `s${i}`), series: [{ name: "s", values }] }));
  const many = await pie(Array.from({ length: 12 }, () => 1));
  assert.equal(shadow(many.querySelector("qm-chart")).querySelectorAll("path.mark").length, 12);
  many.remove();
  const zero = await pie([0, 0]);
  assert.match(shadow(zero.querySelector("qm-chart")).querySelector(".status")!.textContent!, /every value is zero/);
  zero.remove();
});

test("axis labels keep the precision that tells ticks apart", async () => {
  const block = await mount(
    fence("chart", {
      type: "line",
      x: ["a", "b"],
      series: [{ name: "s", values: [1210000, 1290000] }],
      locale: "en-US",
    }),
  );
  const labels = [...shadow(block.querySelector("qm-chart")).querySelectorAll('.axis-label[text-anchor="end"]')].map(
    (label) => label.textContent,
  );
  assert.deepEqual(labels, ["1.2M", "1.22M", "1.24M", "1.26M", "1.28M", "1.3M"]);
  block.remove();
});

test("exported cells are quoted and formulas made inert, while numbers are kept", async () => {
  const block = await mount(
    '| Nome | Obs |\n|---|---|\n| Alfa; Ltda | disse "sim" |\n| =1+1 | -3,2 |\n| @cmd | -R$ 1.200,00 |\n| -cmd | +55 11 |\n| -5 % | ok |',
  );
  const wrapper = block.querySelector("qm-table") as HTMLElement & { delimited(delimiter: string): Promise<string> };
  const [, ...rows] = (await wrapper.delimited(";")).split("\r\n");
  assert.deepEqual(rows, [
    '"Alfa; Ltda";"disse ""sim"""',
    `"'=1+1";-3,2`,
    `"'@cmd";-R$ 1.200,00`,
    `"'-cmd";"'+55 11"`,
    `-5 %;ok`,
  ]);
  block.remove();
});
