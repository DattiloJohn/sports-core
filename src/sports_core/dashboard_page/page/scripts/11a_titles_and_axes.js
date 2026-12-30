/* The title and axes a viewer writes over a chart's own: names, ranges, number format, a target line and labels.
   They are kept with the chart, so the Explorer, the chart board and the Dashboard tab all show the same. */
// ---------------------------------------------------------------- titles and axes
// state.opts.look holds only what the viewer filled in, and `for`: the table, chart and columns it was written for. With
// another column on show the words would be wrong, so they are not used then; they return when the column does.
let lookInUse = {}, plotAxes = {};   // while a chart is being drawn: its look, and the axes an SVG chart has drawn

const NUMBER_FORMATS = {
  auto: ["Automatic", v => fmt(v)],
  whole: ["1,235", v => v.toLocaleString("en-US", { maximumFractionDigits: 0 })],
  one: ["1,234.5", v => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })],
  two: ["1,234.50", v => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })],
  three: ["0.250", v => v.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })],
  short: ["1.2K", v => v.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })],
  percent: ["Share as percent (0.25 → 25%)", v => v.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 })],
  dollars: ["$1,235", v => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })],
};
const formatNumber = (v, format = "auto") => finite(v) ? (NUMBER_FORMATS[format] ?? NUMBER_FORMATS.auto)[1](v) : "–";

/** The colors, lines and sizes of a chart. Unlike its words they stay when it shows other columns. */
const CHART_STYLE = [
  ...Array.from({ length: 8 }, (_, i) => ({ key: `color${i + 1}`, label: `Color ${i + 1}`, kind: "color", auto: i ? `--s${i + 1}` : "--single" })),
  { key: "lineWidth", label: "Line width", kind: "number", min: 0.5, max: 12, marks: "line" },
  { key: "lineStyle", label: "Line style", kind: "select", options: [["", "Automatic"], ["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]], marks: "line" },
  { key: "pointSize", label: "Point size", kind: "number", min: 0, max: 20, marks: "line scatter" },
  { key: "lineFill", label: "Fill under the lines", kind: "check", marks: "line" },
  { key: "barWidth", label: "Bar width (% of its space)", kind: "number", min: 10, max: 100, marks: "bar" },
  { key: "barCorner", label: "Rounding of the bars", kind: "number", min: 0, max: 30, marks: "bar" },
  { key: "labelColor", label: "Values written on the chart", kind: "color", auto: "--ink", marks: "bar line" },
  { key: "labelEdge", label: "Outline of those values", kind: "color", auto: "--surface", marks: "bar line" },
  { key: "targetColor", label: "Target line", kind: "color", auto: "--ink-2", marks: "bar line scatter" },
  { key: "targetWidth", label: "Target line width", kind: "number", min: 0.5, max: 10, marks: "bar line scatter" },
  { key: "axisColor", label: "Axis words and numbers", kind: "color", auto: "--muted", marks: "bar line scatter" },
  { key: "axisSize", label: "Size of the axis words", kind: "number", min: 6, max: 40, marks: "bar line scatter" },
  { key: "gridColor", label: "Grid lines", kind: "color", auto: "--grid", marks: "bar line scatter" },
  { key: "font", label: "Font of the axes", kind: "select", options: pageSettings.fontOptions, marks: "bar line scatter" },
];
const CHART_STYLE_KEYS = new Set(CHART_STYLE.map(c => c.key));

/** What a chart's words describe: change any of it and a title written before may be wrong. */
function lookKey({ table, chart, fields, opts }) {
  const o = { ...OPT_DEFAULTS, ...opts };
  const read = CHARTS[chart].fields.filter(f => ["column", "columns"].includes(f.kind) || f.id.startsWith("agg"))
    .filter(f => !(f.id === "y" && fields.agg === "count" && USES_MEASURE.has(chart)));
  return JSON.stringify([table, chart, ...read.map(f => fields[f.kind === "columns" ? `${f.id}_${chart}` : f.id] || ""),
    chart === "histogram" && !!fields.group?.length, o.gameNumber, o.transform, o.index, o.compare, o.weight]);
}
/** The look of the chart in ``spec``: its style, and its words unless they were written for other columns. */
function lookOf(spec) {
  const look = spec.opts?.look;
  if (!look) return {};
  const words = look.for && look.for === lookKey(spec) ? Object.entries(look).filter(([key]) => !CHART_STYLE_KEYS.has(key)) : [];
  return { ...Object.fromEntries(words), ...cleanStyle(look, CHART_STYLE) };
}
/** ``spec``'s options with one part of its look changed; an empty value takes the part out. */
function withLook(spec, changes, under = {}) {
  const kept = Object.entries({ ...lookOf(spec), ...changes }).filter(([key, v]) => v !== "" && (v !== false || under[key]) && v !== null && v !== undefined);
  return { ...spec.opts, look: kept.some(([key]) => key !== "for") ? { ...Object.fromEntries(kept), for: lookKey(spec) } : null };
}

const FIXED_VALUES = new Set(["funnel", "pyramid"]);   // mirrored around zero: a range or format of the viewer's would misstate them
/** The axes a finished chart shows: { x, y, y2 }, each with its scale's id, its own title and its kind. X is the axis of the
    categories or times, also when the bars lie down and it is on the left. */
function chartAxes(chart) {
  const flipped = chart.options.indexAxis === "y", axes = {};
  for (const [name, id] of [["x", flipped ? "y" : "x"], ["y", flipped ? "x" : "y"], ["y2", "y1"]]) {
    const scale = chart.options.scales?.[id];
    if (!scale || scale.display === false) continue;
    const isDate = state.chart === "gantt" ? name === "y" : name === "x" && columnInfo(state.fields.x)?.role === "date";
    const kind = scale.type === "category" ? "category" : isDate ? "date" : name === "y" && FIXED_VALUES.has(state.chart) ? "fixed" : "number";
    axes[name] = { id, title: scale.title?.text || "", kind };
  }
  return axes;
}

/** Sets the ranges asked for; returns what to tell the reader about them. */
function applyRanges(chart, look, axes) {
  const notes = [];
  for (const name of ["x", "y"]) {
    const axis = axes[name];
    if (!axis || !["number", "date"].includes(axis.kind)) continue;
    const value = text => { const v = text === undefined || text === "" ? NaN : axis.kind === "date" ? Date.parse(text) : Number(text); return finite(v) ? v : null; };
    let lo = value(look[`${name}Min`]), hi = value(look[`${name}Max`]);
    const scale = chart.options.scales[axis.id], label = name.toUpperCase();
    if (scale.type === "logarithmic") {
      if ([lo, hi].some(v => v !== null && v <= 0)) notes.push(` · a log ${label} axis cannot reach 0: that end is automatic`);
      if (lo <= 0) lo = null;
      if (hi <= 0) hi = null;
    }
    if (lo === null && hi === null) continue;
    if (lo !== null && hi !== null && lo >= hi) { notes.push(` · ${label} axis range not used: its start must be below its end`); continue; }
    if (lo !== null) scale.min = lo;
    if (hi !== null) scale.max = hi;
    const write = v => (axis.kind === "date" ? fmtDate(v) : fmt(v));
    notes.push(` · ${label} axis set by hand${lo !== null ? ` from ${write(lo)}` : ""}${hi !== null ? ` to ${write(hi)}` : ""}`);
    if (name === "y" && lo > 0 && chart.data.datasets.some(d => (d.type || chart.config.type) === "bar")) notes.push(" (bar lengths are not proportional to values)");
  }
  return notes;
}

const MAX_LABELS = 60;   // more values than this written on a chart cover each other
function applyValueLabels(chart, look) {
  const sets = chart.data.datasets.filter(d => !d.markLabels && ["bar", "line"].includes(d.type || chart.config.type));
  const value = p => (typeof p === "number" ? p : p && !Array.isArray(p) ? p.y : null);
  if (sets.reduce((n, d) => n + d.data.length, 0) > MAX_LABELS) return [` · values not written on the chart: more than ${MAX_LABELS}`];
  for (const d of sets) { d.markLabels = d.data.map(p => (finite(value(p)) ? formatNumber(value(p), look.format) : "")); Object.assign(d, { labelColor: look.labelColor, labelEdge: look.labelEdge }); }
  return [];
}
function applyTarget(chart, look, axis) {
  const target = Number(look.target), scale = chart.options.scales[axis.id], drawn = chart.scales[axis.id], notes = [];
  if (!finite(target)) return notes;
  if (target > drawn.max && !look.yMax) scale.suggestedMax = target;
  if (target < drawn.min && !look.yMin) scale.suggestedMin = target;
  const lines = chart.options.plugins.refLines?.lines ?? [];
  chart.options.plugins.refLines = { lines: [...lines, { axis: axis.id, kind: "ref", value: target, color: look.targetColor, edge: look.labelEdge, width: look.targetWidth, label: look.noTargetLabel ? "" : `${look.targetLabel || "Target"} ${formatNumber(target, look.format)}` }] };
  if (!look.highlight) return notes;
  const bars = chart.data.datasets.filter(d => (d.type || chart.config.type) === "bar");
  if (bars.length !== 1 || !bars[0].data.every(v => v === null || typeof v === "number")) return [" · bars are colored by the target only when each category has one bar"];
  const meets = v => (look.highlight === "above" ? v >= target : v <= target), plain = alpha(token("--muted"), 0.55);
  bars[0].backgroundColor = bars[0].data.map(v => (v !== null && meets(v) ? seriesColor(0, 1) : plain));
  return [` · colored: at or ${look.highlight} the target`];
}

const LINE_DASHES = { solid: [], dashed: [7, 5], dotted: [2, 4] };
const kindOf = (set, chart) => set.type || chart.config.type;
/** The viewer's widths, sizes and axis colors; the colors of the series are in place already (seriesColor). */
function applyChartStyle(chart, look, axes) {
  const given = pairs => Object.fromEntries(Object.entries(pairs).filter(([, v]) => v !== undefined));
  for (const set of chart.data.datasets) {
    const kind = kindOf(set, chart);
    if (kind === "bar") Object.assign(set, given({ barPercentage: look.barWidth && look.barWidth / 100, categoryPercentage: look.barWidth && 1, borderRadius: look.barCorner }));
    if (kind === "line" && set.showLine !== false && set.borderWidth !== 0) {   // not the edges of a band, or marks without a line
      Object.assign(set, given({ borderWidth: look.lineWidth, borderDash: LINE_DASHES[look.lineStyle], pointRadius: look.pointSize }));
      if (look.lineFill && !set.fill) Object.assign(set, { fill: "origin", backgroundColor: alpha(set.borderColor, 0.18) });
    }
    if (kind === "scatter" && look.pointSize !== undefined) set.pointRadius = look.pointSize;
  }
  for (const { id } of Object.values(axes)) {
    const { title, ticks, grid } = chart.options.scales[id];
    if (look.axisColor) title.color = ticks.color = look.axisColor;
    if (look.gridColor) grid.color = look.gridColor;
    if (look.axisSize) { title.font = { ...title.font, size: chartPx(look.axisSize) }; ticks.font = { ...ticks.font, size: chartPx(look.axisSize) }; }
    if (look.font) { const family = pageSettings.useFont(look.font); title.font = { ...title.font, family }; ticks.font = { ...ticks.font, family }; }
  }
}

/** Puts the look of the chart being drawn over it, and keeps its own words in ``out.auto`` for the boxes to show. */
function applyLook(out) {
  const look = lookInUse, chart = surface.chart;
  out.auto = { title: out.title, axes: chart ? chartAxes(chart) : plotAxes, series: colorsUsed, legend: !!out.legend?.length,
    marks: chart ? [...new Set(chart.data.datasets.map(set => kindOf(set, chart)))] : [] };
  if (look.title) out.title = look.title;
  if (look.noLegend) out.legend = null;
  const { axes } = out.auto;
  if (!chart || !axes.y || !Object.keys(look).length) return;
  applyChartStyle(chart, look, axes);
  for (const [name, { id }] of Object.entries(axes)) {
    const scale = chart.options.scales[id], title = look[`${name}Title`];
    if (title) { scale.title.display = true; scale.title.text = title; }
    if (look.noGrid) scale.grid.display = false;
  }
  if (look.format && axes.y.kind === "number") chart.options.scales[axes.y.id].ticks.callback = v => formatNumber(v, look.format);
  const notes = applyRanges(chart, look, axes);
  if (axes.y.kind === "number" && look.target !== undefined) notes.push(...applyTarget(chart, look, axes.y));
  if (look.labels) notes.push(...applyValueLabels(chart, look));
  chart.update("none");
  out.note = (out.note || "") + notes.join("");
}

// ---- the boxes to fill in, for the Explorer and for a chart on a dashboard
/** The boxes for ``look``, with the chart's own words (``auto``) shown where the viewer wrote nothing: first the words, then the axes. */
function lookBoxes(look, { title, axes, marks = [], legend }) {
  const box = (key, label, kind, more) => ({ set: `look.${key}`, label, kind, value: look[key] ?? "", ...more });
  const words = [box("title", "Title", "text", { hint: title })], names = { x: "X axis title", y: "Y axis title", y2: "Right axis title" };
  const boxes = Object.entries(axes).flatMap(([name, axis]) => [box(`${name}Title`, names[name], "text", { hint: axis.title || "None" }),
    ...(name !== "y2" && ["number", "date"].includes(axis.kind) ? [["Min", "from"], ["Max", "to"]].map(([end, word]) => box(name + end, `${name.toUpperCase()} axis ${word}`, axis.kind)) : [])]);
  if (axes.y?.kind === "number") boxes.push(
    box("format", "Numbers on the Y axis", "select", { options: Object.entries(NUMBER_FORMATS).map(([key, [label]]) => [key === "auto" ? "" : key, label]) }),
    box("target", "Target line at", "number", { hint: "None" }), box("targetLabel", "Name of the target", "text", { hint: "Target" }), box("noTargetLabel", "Draw the target without its name", "check"),
    ...(!marks.includes("bar") ? [] : [box("highlight", "Color bars by the target", "select", { options: [["", "No"], ["above", "At or above it"], ["below", "At or below it"]] })]), ...(marks.includes("bar") || marks.includes("line") ? [box("labels", "Write the values on the chart", "check")] : []));
  if (axes.y?.id) boxes.push(box("noGrid", "Hide the grid lines", "check"));
  return { words, axes: [...boxes, ...(legend || look.noLegend ? [box("noLegend", "Hide the legend", "check")] : [])] };
}
/** The boxes for the colors and lines the chart on show has. */
const chartStyleBoxes = (look, { series = 8, marks = [] }, under) => styleBoxes("look", CHART_STYLE.filter(c => (c.marks ? c.marks.split(" ").some(mark => marks.includes(mark)) : Number(c.key.slice(5)) <= series)), look, under);

function renderLook(auto) {
  const look = lookOf(state), { words, axes } = lookBoxes(look, auto);
  $("look-card").hidden = false;
  renderBoxes($("look-body"), [{ title: "Words and axes", open: true, boxes: [...words, ...axes] }, { title: "Colors and lines", open: false, boxes: chartStyleBoxes(look, auto) }]);
  $("look-reset").hidden = !Object.keys(look).length;
}
const setLook = (set, value) => { state.opts = withLook(state, { [set.replace("look.", "")]: value }); render(); };
$("look-body").addEventListener("change", e => { if (e.target.dataset.set) setLook(e.target.dataset.set, boxValue(e.target)); });
$("look-body").addEventListener("click", e => { if (e.target.dataset.auto) setLook(e.target.dataset.auto, ""); });
$("look-reset").addEventListener("click", () => { state.opts = { ...state.opts, look: null }; render(); });
