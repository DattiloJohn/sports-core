/* Draws the column of controls on the left of the Explorer tab: the table, the chart, its columns and the filters. */
// ---------------------------------------------------------------- controls
function renderTableSelect() {
  const q = $("table-search").value.trim().toLowerCase();
  const sel = $("table");
  const bySchema = {};
  for (const t of TABLES.values()) {
    if (q && !t.table.toLowerCase().includes(q) && !t.columns.some(c => c.name.toLowerCase().includes(q))) continue;
    (bySchema[t.schema] ||= []).push(t);
  }
  sel.innerHTML = Object.entries(bySchema).map(([schema, ts]) =>
    `<optgroup label="${schema === "query" ? "your query" : schema === "model" ? "your data models" : schema}">` + ts.map(t =>
      `<option value="${esc(t.table)}">${esc(t.table.split(".")[1])} · ${t.rows.toLocaleString()}</option>`).join("") + "</optgroup>").join("");
  if ([...sel.options].some(o => o.value === state.table)) sel.value = state.table;
  else if (!q) sel.value = state.table;
}

function renderTableMeta() {
  const m = meta();
  const roles = m.columns.reduce((a, c) => (a[c.role] = (a[c.role] || 0) + 1, a), {});
  $("table-meta").textContent = `${counted(m.rows, "row")} · ${counted(m.columns.length, "column")} (${roles.numeric || 0} numeric, ${roles.category || 0} text, ${roles.date || 0} date) · ${m.table === QUERY_TABLE ? "the result of your SQL query" : m.spec ? `a data model built from ${m.spec.base}` : `${(m.bytes / 1e6).toFixed(1)} MB`}` +
    (m.dropped?.length ? ` · not exported: ${m.dropped.join(", ")}` : "");
}

const groupOf = chart => chart.group || "Basic";
let openGroup = "", openedFor = "";   // the kind of chart whose buttons are shown, and the chart that opened it
/** The kinds of chart in the strip, and the buttons of the open kind. A new chart opens its own kind. */
function renderChartTypes() {
  if (openedFor !== state.chart) { openedFor = state.chart; openGroup = groupOf(CHARTS[state.chart]); }
  const groups = [...new Set(Object.values(CHARTS).map(groupOf))];
  $("chart-groups").innerHTML = groups.map(g => {
    const [label, path] = CHART_GROUPS[g] || [g];
    const inUse = g === groupOf(CHARTS[state.chart]) ? ' class="in-use"' : "";
    return `<button type="button"${inUse} data-chart-group="${esc(g)}" aria-pressed="${g === openGroup}" title="${esc(g)}">${icon(path)}${esc(label)}</button>`;
  }).join("");
  $("chart-group-name").textContent = openGroup === "Basic" ? "Basic charts" : openGroup;
  $("chart-types").innerHTML = Object.entries(CHARTS).filter(([, c]) => groupOf(c) === openGroup)
    .map(([k, c]) => `<button type="button" data-chart="${k}" aria-pressed="${k === state.chart}">${icon(CHART_ICONS[k])}${c.label}</button>`).join("");
}

function renderFields() {
  const chart = CHARTS[state.chart];
  const html = [];
  for (const f of chart.fields) {
    const id = `field-${f.id}`;
    if (f.id === "y" && USES_MEASURE.has(state.chart) && state.fields.agg === "count") continue;
    if (f.kind === "column") {
      html.push(`<div class="field"><span id="${id}-label">${f.label}</span>${pickerButton(id, state.fields[f.id], { kind: "field", key: f.id, label: f.label, roles: f.roles.join(","), optional: f.optional ? "1" : "" })}<span class="def" id="${id}-def">${esc(defOf(state.fields[f.id]))}</span></div>`);
    } else if (f.kind === "group") {
      const chosen = state.fields.group;
      html.push(`<div class="field"><span id="${id}-label">${f.label}</span>${pickerButton(id, chosen, { kind: "multi", key: "group", label: f.label, roles: f.roles.join(","), max: String(f.max), join: " × " })}` +
        `<span class="def">${chosen.length ? `${chosen.map(n => `<code data-col="${esc(n)}">${esc(n)}</code>`).join(" × ")}: one series per combination.` : "Pick 1 to 3 columns; each combination of their values gets its own series."}</span></div>`);
    } else if (f.kind === "columns") {
      const key = `${f.id}_${state.chart}`;
      const chosen = state.fields[key];
      const total = columnsWithRole(f.roles).length;
      const shownNames = chosen.length > 24 ? [...chosen.slice(0, 24), `… ${chosen.length - 24} more`] : chosen;
      html.push(`<div class="field"><span id="${id}-label">${f.label}</span>${pickerButton(id, chosen, { kind: "multi", key, label: f.label, roles: f.roles.join(","), max: String(f.max), total: String(total) })}` +
        `<span class="def">${shownNames.map(n => n.startsWith("… ") ? esc(n) : `<code data-col="${esc(n)}">${esc(n)}</code>`).join(", ")}</span></div>`);
    } else if (f.kind === "number") {
      html.push(`<label class="field" for="${id}">${f.label}<input type="number" id="${id}" data-field="${f.id}" min="${f.min}" max="${f.max}" value="${state.fields[f.id]}"></label>`);
    } else if (f.kind === "select") {
      const opts = f.options.map(([v, l]) => `<option value="${v}"${v === state.fields[f.id] ? " selected" : ""}>${l}</option>`).join("");
      html.push(`<label class="field" for="${id}">${f.label}<select id="${id}" data-field="${f.id}">${opts}</select></label>`);
    } else if (f.kind === "check") {
      html.push(`<label class="check" for="${id}"><input type="checkbox" id="${id}" data-field="${f.id}"${state.fields[f.id] ? " checked" : ""}>${f.label}</label>`);
    }
  }
  $("fields").innerHTML = html.join("");
}

function renderFilters() {
  const html = state.filters.map((f, i) => {
    const info = columnInfo(f.column);
    let body;
    if (info.role === "numeric") {
      body = `<div class="row"><input type="number" step="any" id="filter-${i}-min" data-filter="${i}" data-key="min" placeholder="Min" aria-label="Minimum" value="${f.min ?? ""}">` +
             `<input type="number" step="any" id="filter-${i}-max" data-filter="${i}" data-key="max" placeholder="Max" aria-label="Maximum" value="${f.max ?? ""}"></div>`;
    } else if (info.role === "date") {
      body = `<div class="row"><input type="date" id="filter-${i}-min" data-filter="${i}" data-key="min" aria-label="From" value="${f.min ?? ""}">` +
             `<input type="date" id="filter-${i}-max" data-filter="${i}" data-key="max" aria-label="To" value="${f.max ?? ""}"></div>`;
    } else {
      body = `<input type="text" id="filter-${i}-values" data-filter="${i}" data-key="values" list="filter-${i}-list" placeholder="Values, comma separated" aria-label="Values" value="${esc(f.values ?? "")}"><datalist id="filter-${i}-list"></datalist>`;
    }
    return `<div class="filter"><div class="row">${pickerButton(`filter-${i}-column`, f.column, { kind: "filter", index: String(i), roles: "numeric,category,date", label: "Filter column" })}` +
      `<button type="button" class="ghost remove" data-remove="${i}" aria-label="Remove filter">Remove</button></div><span class="def">${esc(defOf(f.column))}</span>${body}</div>`;
  }).join("");
  $("filters").innerHTML = html;
  $("add-filter").hidden = state.filters.length >= 4;
  state.filters.forEach((f, i) => { if (columnInfo(f.column).role === "category") fillDatalist(i, f.column); });
}

async function fillDatalist(i, column) {
  const cols = await loadColumns(meta(), [column]);
  const counts = new Map();
  for (const v of cols[column]) if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200);
  const list = $(`filter-${i}-list`);
  if (list) list.innerHTML = top.map(([v, n]) => `<option value="${esc(v)}">${counted(n, "row")}</option>`).join("");
}

function renderControls() {
  // an option naming a column goes with it when the table changes
  for (const id of ["weight", "compare", "facet", "playBy"]) if (state.opts[id] && !columnInfo(state.opts[id])) state.opts[id] = "";
  ensureFields();
  renderTableSelect();
  renderTableMeta();
  renderPresets();
  renderChartTypes();
  renderFields();
  renderOptions();
  renderFilters();
  renderModelCard();
}

// ---------------------------------------------------------------- filters
function filterColumns() { return state.filters.map(f => f.column); }
/** The values a text filter keeps: typed with commas between them, or a list when they were picked (a value may hold a comma). */
const filterValues = f => (Array.isArray(f.values) ? f.values.map(String) : String(f.values ?? "").split(",").map(s => s.trim()).filter(Boolean));
function rowMask(cols, n) {
  const active = state.filters.map(f => {
    const info = columnInfo(f.column), v = cols[f.column];
    if (info.role === "category") {
      const set = new Set(filterValues(f));
      return set.size ? i => v[i] !== null && set.has(String(v[i])) : null;
    }
    const parse = x => x === "" || x === undefined || x === null ? null : info.role === "date" ? Date.parse(x + "T00:00:00Z") : Number(x);
    const lo = parse(f.min), hi = parse(f.max);
    const hiEnd = info.role === "date" && hi !== null ? hi + 86400000 : hi;
    if (lo === null && hi === null) return null;
    return i => finite(v[i]) && (lo === null || v[i] >= lo) && (hiEnd === null || (info.role === "date" ? v[i] < hiEnd : v[i] <= hiEnd));
  }).filter(Boolean);
  const keep = [];
  for (let i = 0; i < n; i++) if (active.every(t => t(i))) keep.push(i);
  return { keep, active: active.length };
}

function sqlWhere(extra = []) {
  const parts = [];
  for (const f of state.filters) {
    const info = columnInfo(f.column), c = q(f.column);
    if (info.role === "category") {
      const vals = filterValues(f);
      if (vals.length) parts.push(`CAST(${c} AS VARCHAR) IN (${vals.map(v => `'${v.replace(/'/g, "''")}'`).join(", ")})`);
    } else {
      const lit = x => info.role === "date" ? `DATE '${x}'` : Number(x);
      if (f.min !== undefined && f.min !== "") parts.push(`${c} >= ${lit(f.min)}`);
      if (f.max !== undefined && f.max !== "") parts.push(info.role === "date" ? `${c} < ${lit(f.max)} + INTERVAL 1 DAY` : `${c} <= ${lit(f.max)}`);
    }
  }
  parts.push(...extra);
  return parts.length ? `\nWHERE ${parts.join("\n  AND ")}` : "";
}
const q = name => `"${name.replace(/"/g, '""')}"`;
const tableFrom = () => {
  if (meta().sql) return `FROM (\n${meta().sql}\n) AS result`;   // a query result or a data model
  const [s, t] = state.table.split(".");
  return `FROM ${s}.${q(t)}`;
};
const fromSql = () => gameNumberActive ? gameNumberFrom() : tableFrom();

