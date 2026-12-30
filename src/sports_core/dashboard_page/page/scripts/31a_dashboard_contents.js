/* What a dashboard is made of, and the rules for changing one. Nothing here draws or reads the page.
   A dashboard: { name, about, style, tiles, filters, views, at }. A tile is a chart, a number, a text or an image, `w` of 12 columns wide and `h`
   rows tall; `x` is the column it starts in, when it has one. `style` holds only what was chosen: a tile's own lies over the dashboard's. */
// ---------------------------------------------------------------- what a dashboard holds
const MAX_TILES = 40, TILE_COLUMNS = 12;
const tileRows = kind => [kind === "text" || kind === "image" ? 1 : 2, 24];   // a heading needs one row
const TILE_SIZES = { chart: { w: 6, h: 5 }, number: { w: 3, h: 3 }, text: { w: 12, h: 1 }, image: { w: 3, h: 3 } };
const IMAGE_SOURCE = /^(https:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/;
// ---------------------------------------------------------------- what can be styled
// `at` says which parts of a tile (or of the page) a value goes to, "" being the whole; `css` the property it sets, in `unit`:
// "text" grows with the page's text size. `rules` are what a tick does. Without `css` or `rules`, the drawing reads the value.
const DASH_WORDS = ".dash-top, #dash-filters, #dash-grid";   // the dashboard without the panel beside it
const ALIGNMENTS = [["", "Automatic"], ["left", "Left"], ["center", "Center"], ["right", "Right"]];
const WEIGHTS = [["", "Automatic"], ["400", "Regular"], ["500", "Medium"], ["600", "Semibold"], ["700", "Bold"]];
const ARROWS = { triangles: ["▲", "▼"], arrows: ["↑", "↓"], slanted: ["↗", "↘"], outlines: ["△", "▽"], double: ["⇈", "⇊"], none: ["", ""] };
const TILE_STYLE = {
  Card: [
    { key: "bg", label: "Background", kind: "color", auto: "--surface", at: "", css: "background" },
    { key: "edge", label: "Border", kind: "color", auto: "--rule", at: "", css: "border-color" },
    { key: "edgeWidth", label: "Border width", kind: "number", min: 0, max: 12, at: "", css: "border-width", unit: "px" },
    { key: "corner", label: "Corner rounding", kind: "number", min: 0, max: 60, at: "", css: "border-radius", unit: "px" },
    { key: "pad", label: "Space inside", kind: "number", min: 0, max: 80, at: "", css: "padding", unit: "px" },
    { key: "shadow", label: "Shadow", kind: "select", options: [["", "Automatic"], ["none", "None"], ["0 2px 8px rgba(0, 0, 0, 0.18)", "Soft"], ["0 10px 30px rgba(0, 0, 0, 0.35)", "Strong"]], at: "", css: "box-shadow" },
    { key: "bare", label: "No card: only what is on it", kind: "check", not: "text", at: "", rules: { background: "none", "border-color": "transparent", "box-shadow": "none" } },
  ],
  "Title and subtitle": [
    { key: "align", label: "Words are set", kind: "select", options: ALIGNMENTS, at: ".dash-words, .dash-number, .dash-text", css: "text-align" },
    { key: "titleSize", label: "Title size", kind: "number", min: 8, max: 96, at: ".dash-head h3, .dash-text h2", css: "font-size", unit: "text" },
    { key: "titleColor", label: "Title", kind: "color", auto: "--ink", at: ".dash-head h3, .dash-text h2, .dash-text h4", css: "color" },
    { key: "titleWeight", label: "Title weight", kind: "select", options: WEIGHTS, at: ".dash-head h3, .dash-text h2, .dash-text h4", css: "font-weight" },
    { key: "noTitle", label: "Hide the title", kind: "check", not: "text", at: ".dash-head h3", rules: { display: "none" } },
    { key: "subSize", label: "Subtitle size", kind: "number", not: "text", min: 8, max: 60, at: ".dash-about", css: "font-size", unit: "text" },
    { key: "subColor", label: "Subtitle", kind: "color", not: "text", auto: "--muted", at: ".dash-about", css: "color" },
    { key: "footColor", label: "Small line at the bottom", kind: "color", not: "text", auto: "--muted", at: ".dash-foot, .dash-change, .legend, .dash-menu > summary", css: "color" },
    { key: "noFoot", label: "Hide the small line at the bottom", kind: "check", not: "text image" },
  ],
  "Number and arrow": [
    { key: "valueSize", label: "Number size", kind: "number", min: 10, max: 160, at: ".dash-number > b", css: "font-size", unit: "text" },
    { key: "valueColor", label: "Number", kind: "color", auto: "--ink", at: ".dash-number > b:not([class])", css: "color" },
    { key: "valueByTarget", label: "Color the number by its target", kind: "check" },
    { key: "good", label: "Arrow and change when better", kind: "color", auto: "--pos-rgb", at: ".dash-good", css: "color" },
    { key: "bad", label: "Arrow and change when worse", kind: "color", auto: "--red-text", at: ".dash-poor", css: "color" },
    { key: "same", label: "When nothing changed", kind: "color", auto: "--muted", at: ".dash-same", css: "color" },
    { key: "arrows", label: "Arrow shape", kind: "select", options: [["", "▲ ▼"], ...Object.entries(ARROWS).slice(1).map(([key, pair]) => [key, pair.join(" ").trim() || "No arrow"])] },
    { key: "changeSize", label: "Size of the change", kind: "number", min: 8, max: 60, at: ".dash-change", css: "font-size", unit: "text" },
    { key: "versus", label: "Word before the earlier value", kind: "text", hint: "vs" },
    { key: "noBefore", label: "Hide the earlier value", kind: "check" },
    { key: "noChange", label: "Hide the change", kind: "check" },
    { key: "trend", label: "Small trend", kind: "select", options: [["", "Line and area"], ["line", "Line"], ["bars", "Bars"], ["none", "None"]] },
    { key: "trendColor", label: "Small trend color", kind: "color", auto: "--single", at: ".dash-number svg", css: "color" },
  ],
  Table: [
    { key: "cellBg", label: "Rows", kind: "color", auto: "--surface", at: "", css: "--table-ground" },
    { key: "cellColor", label: "Words in the rows", kind: "color", auto: "--ink", at: "", css: "--table-ink" },
    { key: "headBg", label: "Column names: background", kind: "color", auto: "--wash", at: "", css: "--table-head" },
    { key: "headWords", label: "Column names", kind: "color", auto: "--ink-2", at: "", css: "--table-head-ink" },
    { key: "tableLine", label: "Lines", kind: "color", auto: "--rule", at: "", css: "--table-line" },
  ],
  Words: [
    { key: "textSize", label: "Text size", kind: "number", min: 8, max: 72, at: ".dash-text p", css: "font-size", unit: "text" },
    { key: "textColor", label: "Text", kind: "color", auto: "--ink-2", at: ".dash-text p", css: "color" },
    { key: "valign", label: "Place in the tile", kind: "select", options: [["", "Bottom"], ["center", "Middle"], ["flex-start", "Top"]], at: ".dash-body", css: "justify-content" },
  ],
};
// `not` names the kinds of tile that lack what a line is about.
/** Which parts of TILE_STYLE each kind of tile has. */
const STYLED_PARTS = { chart: ["Title and subtitle", "Table", "Card"], number: ["Number and arrow", "Title and subtitle", "Card"], text: ["Words", "Title and subtitle", "Card"], image: ["Title and subtitle", "Card"] };
const TABLE_CHARTS = new Set(["table", "pivot", "corr"]);
/** The boxes a tile has: [part, its lines]. */
const styledParts = tile => STYLED_PARTS[tile.kind].filter(part => part !== "Table" || TABLE_CHARTS.has(tile.spec?.chart)).map(part => [part, TILE_STYLE[part].filter(c => !c.not?.includes(tile.kind) && (c.key !== "valueByTarget" || tile.target !== ""))]);
const PAGE_STYLE = {
  "Colors and fonts": [
    { key: "pageBg", label: "Page behind the tiles", kind: "color", auto: "--surface", at: "#dash-page", css: "background" },
    { key: "wordFont", label: "Font", kind: "select", options: pageSettings.fontOptions, at: DASH_WORDS, css: "--body", font: true },
    { key: "titleFont", label: "Font of the titles", kind: "select", options: pageSettings.fontOptions, at: DASH_WORDS, css: "--display", font: true },
  ],
  Spacing: [
    { key: "gap", label: "Space between tiles", kind: "number", min: 0, max: 80 },
    { key: "rowHeight", label: "Height of one row", kind: "number", min: 30, max: 240 },
    { key: "headSpace", label: "Space around the title", kind: "number", min: 0, max: 120, at: ".dash-top", css: "margin-block", unit: "px" },
  ],
  "Title and purpose": [
    { key: "headAlign", label: "Words are set", kind: "select", options: ALIGNMENTS, at: ".dash-top", css: "--dash-side" },
    { key: "headSize", label: "Title size", kind: "number", min: 10, max: 120, at: ".dash-name", css: "font-size", unit: "text" },
    { key: "headColor", label: "Title", kind: "color", auto: "--ink", at: ".dash-name", css: "color" },
    { key: "aboutSize", label: "Purpose size", kind: "number", min: 8, max: 60, at: "#dash-about", css: "font-size", unit: "text" },
    { key: "aboutColor", label: "Purpose", kind: "color", auto: "--ink-2", at: "#dash-about", css: "color" },
    { key: "noHead", label: "Hide both", kind: "check", at: ".dash-top", rules: { display: "none" } },
  ],
  "Filter bar": [
    { key: "filterBg", label: "Background", kind: "color", auto: "--wash", at: ".dash-filters", css: "background" },
    { key: "filterColor", label: "Names", kind: "color", auto: "--ink-2", at: ".dash-filter-name", css: "color" },
    { key: "filterCorner", label: "Corner rounding", kind: "number", min: 0, max: 60, at: ".dash-filters", css: "border-radius", unit: "px" },
  ],
};
const TILE_CONTROLS = Object.values(TILE_STYLE).flat(), PAGE_CONTROLS = Object.values(PAGE_STYLE).flat(), DASHBOARD_CONTROLS = [...PAGE_CONTROLS, ...TILE_CONTROLS, ...CHART_STYLE];
/** What of a dashboard's style a tile takes. Words between the cards are not a card, so they take no card's colors. */
const underStyle = (page, kind) => cleanStyle(page, STYLED_PARTS[kind].filter(part => kind !== "text" || part !== "Card").flatMap(part => TILE_STYLE[part]));
/** Readable automatic colors on a background the viewer chose, which may be light in a dark theme or the other way round. */
function paletteOn(ground) {
  const [r, g, b] = [1, 3, 5].map(i => (parseInt(ground.slice(i, i + 2), 16) / 255) ** 2.2), light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18;
  const [ink, soft, grid, good, bad] = light ? ["#14140f", "#4a4944", "#c9c7be", "#1d5fae", "#a01f1d"] : ["#fbfaf5", "#d4d1c6", "#5c5a52", "#8fbcf5", "#f5abab"];
  const toInk = i => Math.round(0.94 * parseInt(ground.slice(i, i + 2), 16) + 0.06 * parseInt(ink.slice(i, i + 2), 16)).toString(16).padStart(2, "0");
  return { ink, soft, grid, good, bad, wash: `#${[1, 3, 5].map(toInk).join("")}` };
}
function inkOn(ground) {
  if (!ground) return {};
  const { ink, soft, grid, good, bad } = paletteOn(ground);
  return { titleColor: ink, valueColor: ink, headColor: ink, labelColor: ink, subColor: soft, footColor: soft, textColor: soft, same: soft, aboutColor: soft, axisColor: soft, targetColor: soft, gridColor: grid, labelEdge: ground, good, bad };
}
/** The chosen color behind a tile: its card's, or the page's where it has no card. */
function groundOf(tile, page) {
  const { bg, bare } = { ...underStyle(page, tile.kind), ...cleanStyle(tile.style, TILE_CONTROLS) };
  return bg && !bare ? bg : bare || tile.kind === "text" ? page.pageBg : undefined;
}
/** The theme's colors where a tile has a background the viewer chose, for everything drawn on it. */
function themeOn(ground) {
  if (!ground) return {};
  const { ink, soft, grid, good, wash } = paletteOn(ground);
  return { "--surface": ground, "--ink": ink, "--ink-2": soft, "--muted": soft, "--rule": grid, "--grid": grid, "--wash": wash, "--accent": good };
}
function tileStyle(tile, page) {
  const chosen = { ...underStyle(page, tile.kind), ...cleanStyle(tile.style, TILE_CONTROLS) }, { cellBg, headBg } = chosen;
  const table = { ...(cellBg ? { cellColor: paletteOn(cellBg).ink, tableLine: paletteOn(cellBg).grid } : {}), ...(headBg ? { headWords: paletteOn(headBg).ink } : {}) };
  return { ...cleanStyle(inkOn(groundOf(tile, page)), TILE_CONTROLS), ...table, ...chosen };
}

const newTileId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const makeTile = (kind, content) => ({ id: newTileId(), kind, ...TILE_SIZES[kind], ...content });
const emptyDashboard = (name, tiles = []) => ({ name, tiles, filters: [], views: [], at: new Date().toISOString() });
const between = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo));
const isObject = v => !!v && typeof v === "object" && !Array.isArray(v);
/** `base`, or `base (2)`, `base (3)` and so on: a name no other dashboard has. */
function freeName(base, taken) {
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} (${n})`;
  return name;
}

/** Filters from a file, without the ones that cannot be read. */
const cleanFilters = list => (Array.isArray(list) ? list : []).filter(f => isObject(f) && typeof f.column === "string" && ["category", "numeric", "date"].includes(f.role))
  .map(({ column, role, label, one, values, min, max }) => ({ column, role, ...(label ? { label: String(label) } : {}), ...(one ? { one: true } : {}), ...(Array.isArray(values) ? { values: values.map(String) } : {}), ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }));
/** A tile from a file, or null when it is not one this page could have made. */
function cleanTile(raw) {
  if (!isObject(raw) || !(raw.kind in TILE_SIZES)) return null;
  const size = { w: between(raw.w ?? TILE_SIZES[raw.kind].w, 2, TILE_COLUMNS), h: between(raw.h ?? TILE_SIZES[raw.kind].h, ...tileRows(raw.kind)) };
  const tile = { id: newTileId(), kind: raw.kind, ...size };
  const style = cleanStyle(raw.style, TILE_CONTROLS);
  if (Object.keys(style).length) tile.style = style;
  if (finite(raw.x) && raw.x >= 1) tile.x = between(raw.x, 1, TILE_COLUMNS);
  if (raw.kind === "text") return { ...tile, text: String(raw.text ?? "") };
  if (raw.about) tile.about = String(raw.about);
  if (raw.kind === "image") return { ...tile, title: String(raw.title ?? ""), alt: String(raw.alt ?? ""), src: IMAGE_SOURCE.test(raw.src) ? raw.src : "", fit: raw.fit === "cover" ? "cover" : "contain" };
  if (raw.fixed) tile.fixed = true;
  if (Array.isArray(raw.ignores)) tile.ignores = raw.ignores.map(String);
  if (raw.kind === "number") {
    if (typeof raw.table !== "string" || !Object.hasOwn(AGGREGATIONS, raw.agg)) return null;
    for (const key of ["title", "table", "agg", "column", "by", "target", "better", "format", "prefix", "suffix"]) tile[key] = String(raw[key] ?? "");
    return tile;
  }
  const spec = raw.spec;
  if (!isObject(spec) || typeof spec.table !== "string" || typeof spec.chart !== "string" || !isObject(spec.fields)) return null;
  tile.spec = { table: spec.table, chart: spec.chart, fields: { group: [], ...spec.fields }, filters: (Array.isArray(spec.filters) ? spec.filters : []).filter(f => typeof f?.column === "string"), opts: isObject(spec.opts) ? spec.opts : {} };
  if (Array.isArray(raw.drill)) tile.drill = raw.drill.filter(name => typeof name === "string");
  return tile;
}
/** A dashboard from a file. An error says why it is not one. */
function cleanDashboard(raw) {
  if (!isObject(raw) || typeof raw.name !== "string" || !raw.name.trim() || !Array.isArray(raw.tiles)) throw new Error("this file does not hold a dashboard");
  const tiles = raw.tiles.map(cleanTile).filter(Boolean).slice(0, MAX_TILES);
  const views = (Array.isArray(raw.views) ? raw.views : []).filter(v => isObject(v) && typeof v.name === "string").map(v => ({ name: v.name, filters: cleanFilters(v.filters) }));
  return { ...emptyDashboard(raw.name.trim().slice(0, 80), tiles), about: String(raw.about ?? ""), style: cleanStyle(raw.style, DASHBOARD_CONTROLS), filters: cleanFilters(raw.filters), views };
}

/** The tiles with the one called `id` at place `to`. */
function movedTile(tiles, id, to) {
  const tile = tiles.find(t => t.id === id), others = tiles.filter(t => t !== tile);
  return tile ? others.toSpliced(Math.max(0, Math.min(others.length, to)), 0, tile) : tiles;
}
const resizedTile = (tile, w, h) => ({ ...tile, w: between(w, 2, TILE_COLUMNS), h: between(h, ...tileRows(tile.kind)) });

const filterIsSet = f => (f.role === "category" ? !!f.values?.length : [f.min, f.max].some(v => v !== undefined && v !== null && v !== ""));
/** The filters that say something, split by whether `columns` has the column they name, of the same kind. */
function filtersFor(columns, filters) {
  const set = filters.filter(filterIsSet), fits = f => columns.some(c => c.name === f.column && c.role === f.role);
  return { used: set.filter(fits), unused: set.filter(f => !fits(f)) };
}
/** A view's or an address's filter values put into the dashboard's own filters; the other filters are cleared. */
const sameColumn = (a, b) => a.column === b.column && a.role === b.role;
const withValues = (filters, chosen) => filters.map(({ values, min, max, ...filter }) => ({ ...(chosen.find(f => sameColumn(f, filter)) ?? {}), ...filter }));
const filterName = f => f.label || f.column;
const describeFilter = f => `${filterName(f)} ${f.role === "category" ? f.values.length > 2 ? `(${f.values.length} chosen)` : `= ${f.values.join(", ")}`
  : f.min === f.max ? `= ${f.min}` : [f.min ? `from ${f.min}` : f.min === 0 ? "from 0" : "", f.max || f.max === 0 ? `to ${f.max}` : ""].filter(Boolean).join(" ")}`;

/** The filter that keeps the category `label` of a chart, or null when it is not one value ("Other", a total). */
function filterForLabel(column, values, label) {
  const { name, role } = column;
  if (role === "category") return values.includes(label) ? { column: name, role, values: [label] } : null;
  const write = role === "date" ? fmtDate : String, found = values.find(v => finite(v) && write(v) === label);
  if (found === undefined) return null;
  const at = role === "date" ? label : found;
  return { column: name, role, min: at, max: at };
}

/** The filters on a number that shows its latest step: one chosen step keeps the earlier ones, to compare it with. */
const untilStep = (filters, by) => filters.map(f => (f.column === by && f.min === f.max ? { ...f, min: undefined } : f));
/** What a number tile shows: the measure over all rows, or at the last step of `by` with the step before and all of them. */
function numberOf(tile, cols, keep, byRole) {
  const measured = rows => AGGREGATIONS[tile.agg].fn(tile.agg === "count" ? rows : rows.map(i => cols[tile.column][i]));
  if (!tile.by) return { value: measured(keep), steps: [], rows: keep.length };
  const steps = new Map(), month = bucketOf("date", "month"), times = cols[tile.by];
  for (const i of keep) {
    if (!finite(times[i])) continue;
    const step = byRole === "date" ? month(times[i]) : times[i], rows = steps.get(step);
    if (rows) rows.push(i); else steps.set(step, [i]);
  }
  const measuredSteps = [...steps].sort((a, b) => a[0] - b[0]).map(([step, rows]) => ({ step: byRole === "date" ? fmtDate(step, "month") : String(step), value: measured(rows), rows: rows.length }));
  const last = measuredSteps.at(-1);
  return { value: last?.value ?? null, step: last?.step, before: measuredSteps.at(-2), steps: measuredSteps, rows: last?.rows ?? 0 };
}
/** Whether `value` reaches `target`, when lower or higher is better; null without a target. */
const meetsTarget = (value, { target, better }) => (target === "" || target === undefined || !finite(value) ? null : better === "lower" ? value <= Number(target) : value >= Number(target));

/** The grid is made of rows this many pixels tall, so that a tile can be as tall as its words need. */
const FINE_ROW = 4;
/** One row and the space under it, in fine rows. */
const rowSteps = (style, scale) => Math.max(1, Math.round(((style?.rowHeight ?? 76) * scale + (style?.gap ?? 12)) / FINE_ROW));
/** The heights of tiles, each { start, tall, missing } in fine rows, when some lack height for their words. The row such a tile
    starts in gets higher for every tile that crosses it, so that tiles stay beside and under the ones they were. */
function stretchedRows(tiles) {
  const more = new Map();
  for (const { start, missing } of tiles) more.set(start, Math.max(missing, more.get(start) ?? 0));
  return tiles.map(({ start, tall }) => [...more].reduce((sum, [row, rows]) => (row >= start && row < start + tall ? sum + rows : sum), tall));
}
