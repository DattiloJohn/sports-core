/* Ready-made pieces for a section of your own: askOnce() gets the numbers, dataTable() writes a table,
   mountChart() draws a chart and addTab() adds a tab. 34_my_section.js shows them in use. */
// ---- the snapshot through DuckDB, on a connection of the page's own, one query at a time
let ownEngine = null, ownConnection = null, ownQueue = Promise.resolve();
const ownCache = new Map();

/** Starts loading the small files of `names`, so they arrive together and not one query after another. */
function prefetch(names) {
  for (const { file, range_read } of names.flatMap(name => fileParts(TABLES.get(name))))
    if (!range_read) fileBuffer(file).catch(() => {});
}
/** The Arrow table for `sql`, through the page's own connection, one query at a time (columns stay typed arrays). */
function snapshotTable(sql) {
  prefetch(referencedTables(sql));
  const run = ownQueue.then(async () => {
    const code = sql.replace(SQL_PIECES, piece => (/^('|--|\/\*|\$\$)/.test(piece) ? " " : piece));   // without texts and comments
    const missing = [...code.matchAll(new RegExp(`\\b(${SCHEMAS})\\.(\\w+)`, "g"))].map(m => `${m[1]}.${m[2]}`).filter(t => !TABLES.has(t));
    if (missing.length) throw new Error(`this snapshot has no ${missing.join(", ")}`);
    await ensureTables(referencedTables(sql));
    const engine = await duckdb();
    if (ownEngine !== engine) { ownEngine = engine; ownConnection = await engine.db.connect(); }
    return ownConnection.query(sql);
  });
  ownQueue = run.catch(() => {});
  return run;
}

/** The rows `sql` gives, each as { column: value }, as the database sends them: a date is a number of milliseconds. */
async function snapshotRows(sql) {
  const table = await snapshotTable(sql);
  const names = table.schema.fields.map(f => f.name), columns = names.map(n => table.getChild(n));
  return Array.from({ length: table.numRows }, (_, r) => {
    const row = {};
    names.forEach((n, k) => { const v = columns[k].get(r); row[n] = typeof v === "bigint" ? Number(v) : v; });
    return row;
  });
}
/** The same, easier to read: numbers as numbers, dates as text such as 2026-12-16, and a very long id exact, as text. */
async function readableRows(sql) {
  const [query, ...more] = splitStatements(sql);
  if (!query || more.length) throw new Error("askOnce() needs exactly one SELECT.");
  const types = await describedColumns(query, snapshotTable);
  // the database's exact decimals and its dates reach the browser as raw whole numbers unless they are converted first
  const sent = (name, type, source) => castFor(name, duckRole(type) === "date" ? "TEXT" : type, source);
  const table = await snapshotTable(convertedQuery(query, types, sent));
  const value = v => (typeof v !== "bigint" ? v : Number.isSafeInteger(Number(v)) ? Number(v) : String(v));   // a long id stays exact, as text
  return table.toArray().map(row => Object.fromEntries(types.map(([name]) => [name, value(row[name])])));
}

/** `load()` once per key; a failed load is tried again next time. */
function cached(key, load) {
  if (!ownCache.has(key)) ownCache.set(key, load().catch(e => { ownCache.delete(key); throw e; }));
  return ownCache.get(key);
}


/** The rows a query gives, kept so that opening the tab again does not ask twice. */
const askOnce = sql => cached(sql, () => readableRows(sql));

/** A table: `head` is [[label, numeric?]], rows are arrays of cell HTML, `foot` one more row. */
function dataTable(head, rows, foot = null, extraClass = "") {
  const th = head.map(([h, n]) => `<th${n ? ' class="num"' : ""}>${h}</th>`).join("");
  const tr = cells => `<tr>${cells.map((c, k) => `<td${head[k]?.[1] ? ' class="num"' : ""}>${c}</td>`).join("")}</tr>`;
  return `<div class="table-wrap"><table class="data ${extraClass}"><thead><tr>${th}</tr></thead><tbody>${rows.map(tr).join("")}</tbody>` +
    (foot ? `<tfoot>${tr(foot)}</tfoot>` : "") + `</table></div>`;
}


// ---- charts in the page's own colors
const chartHolder = label => `<div class="own-chart-box"><canvas role="img" aria-label="${esc(label)}"></canvas></div>`;
const charts = new Map();   // the canvas's id, or its tab and place -> its Chart.js chart

/** New charts get the font and text size chosen under Settings. */
function useSettingsFont() { Object.assign(Chart.defaults.font, { family: token("--body"), size: chartPx(12) }); }
/** Draws a chart on `canvas` in place of the last one drawn under `key`. */
function drawOn(canvas, key, config) {
  charts.get(key)?.destroy();
  useSettingsFont();
  charts.set(key, new Chart(canvas, config));
}
/** Gives a drawn chart the words, lines and tooltip of the theme now chosen. Its series keep their colors until it is drawn again. */
function recolor(chart) {
  const words = token("--ink-2"), { scales = {}, plugins = {} } = chart.options;
  for (const scale of Object.values(scales)) {
    for (const part of [scale.title, scale.ticks]) if (part) part.color = words;
    if (scale.grid) scale.grid.color = token("--grid");
    if (scale.border) scale.border.color = token("--rule");
  }
  if (plugins.legend?.labels) plugins.legend.labels.color = words;
  if (plugins.tooltip) Object.assign(plugins.tooltip, tooltipColors());
  chart.update("none");
}
afterRedraw.push(() => { useSettingsFont(); charts.forEach(recolor); });
/** Draws a chart in a tab's first chartHolder(). For its second one, end with `place` 1, for the third 2, and so on. */
function mountChart(panel, config, place = 0) {
  drawOn(panel.querySelectorAll(".own-chart-box canvas")[place], `${panel.id} ${place}`, config);
}
// the same for the panels under a player card and in the games card, whose canvases have ids: "pp-…" and "gt-…"
const panelHolder = (square, label, id = "pp-canvas") => `<div class="pp-chart${square ? " square" : ""}"><canvas id="${id}" role="img" aria-label="${esc(label)}"></canvas></div>`;
function panelChart(config, id = "pp-canvas") {
  if ($(id)) drawOn($(id), id, config);
}
/** Destroys the charts whose keys start with `prefix`. */
function dropCharts(prefix) {
  for (const [key, chart] of charts) if (key.startsWith(prefix)) { chart.destroy(); charts.delete(key); }
}

function axis(title, extra = {}) {
  return { title: { display: true, text: title, color: token("--ink-2") }, grid: { color: token("--grid") }, ticks: { color: token("--ink-2") }, border: { color: token("--rule") }, ...extra };
}

function chartOptions(x, y, extra = {}) {
  return {
    responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "nearest", intersect: false },
    plugins: { legend: { labels: { color: token("--ink-2"), boxWidth: 12, usePointStyle: true, filter: item => item.text !== "" } }, tooltip: { ...tooltipColors(), ...(extra.tooltip || {}) } },
    scales: { x, y },
  };
}


/** Adds a tab. `draw(panel)` fills it: called each time the tab opens, and again when the theme, fonts or text size change. */
function addTab(label, draw) {
  const words = label.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "tab";
  let name = words;
  for (let n = 2; $(`${name}-panel`); n++) name = `${words}-${n}`;   // two tabs may share a label
  $("tabs").insertAdjacentHTML("beforeend", `<button type="button" role="tab" id="tab-${name}" data-tab="${name}" aria-controls="${name}-panel"
    aria-selected="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>${esc(label)}</button>`);
  $("data-panel").insertAdjacentHTML("afterend", `<div id="${name}-panel" role="tabpanel" aria-labelledby="tab-${name}" hidden></div>`);
  const panel = $(`${name}-panel`);
  const show = async () => {
    if (!panel.innerHTML) panel.innerHTML = '<div class="status">Loading</div>';
    try { await draw(panel); }
    catch (error) { panel.innerHTML = `<div class="status error">This section could not be drawn: ${esc(error.message)}</div>`; }
  };
  const redraw = async () => { await pageSettings.fontsLoaded(); if (!panel.hidden) show(); };
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  tabs.register(name, () => ({ show }));
}

