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
const ALIGNMENTS = [["", "Default"], ["left", "Left"], ["center", "Center"], ["right", "Right"]];
const WEIGHTS = [["", "Default"], ["400", "Regular"], ["500", "Medium"], ["600", "Semibold"], ["700", "Bold"]];
const ARROWS = { triangles: ["▲", "▼"], arrows: ["↑", "↓"], slanted: ["↗", "↘"], outlines: ["△", "▽"], double: ["⇈", "⇊"], none: ["", ""] };
const TILE_STYLE = {
  Card: [
    { key: "bg", help: "The fill color of the tile.", label: "Background", kind: "color", auto: "--surface", at: "", css: "background" },
    { key: "edge", help: "The color of the tile’s border.", label: "Border color", kind: "color", auto: "--rule", at: "", css: "border-color" },
    { key: "edgeWidth", help: "Border thickness in pixels, 0 to 12. 0 removes the border.", label: "Border width", kind: "number", min: 0, max: 12, at: "", css: "border-width", unit: "px" },
    { key: "corner", help: "How rounded the tile’s corners are, in pixels, 0 to 60. 0 is square.", label: "Corner rounding", kind: "number", min: 0, max: 60, at: "", css: "border-radius", unit: "px" },
    { key: "pad", help: "Space between the tile’s edge and its content, in pixels, 0 to 80.", label: "Space inside", kind: "number", min: 0, max: 80, at: "", css: "padding", unit: "px" },
    { key: "shadow", help: "The shadow that lifts the tile off the page.", label: "Shadow", kind: "select", options: [["", "Default"], ["none", "None"], ["0 2px 8px rgba(0, 0, 0, 0.18)", "Soft"], ["0 10px 30px rgba(0, 0, 0, 0.35)", "Strong"]], at: "", css: "box-shadow" },
    { key: "bare", help: "Removes the background, border and shadow, leaving only the content.", label: "No card: only what is on it", kind: "check", not: "text", at: "", rules: { background: "none", "border-color": "transparent", "box-shadow": "none" } },
  ],
  "Title and subtitle": [
    { key: "align", help: "Places the title, number or text at the left, center or right of the tile.", label: "Alignment", kind: "select", options: ALIGNMENTS, at: ".dash-words, .dash-number, .dash-text", css: "text-align" },
    { key: "titleSize", help: "Title size in pixels at 100% text size, 8 to 96.", label: "Title size", kind: "number", min: 8, max: 96, at: ".dash-head h3, .dash-text h2", css: "font-size", unit: "text" },
    { key: "titleColor", help: "The color of the tile’s title.", label: "Title color", kind: "color", auto: "--ink", at: ".dash-head h3, .dash-text h2, .dash-text h4", css: "color" },
    { key: "titleWeight", help: "How heavy the title’s letters are.", label: "Title weight", kind: "select", options: WEIGHTS, at: ".dash-head h3, .dash-text h2, .dash-text h4", css: "font-weight" },
    { key: "noTitle", help: "Removes the title from the tile.", label: "Hide the title", kind: "check", not: "text", at: ".dash-head h3", rules: { display: "none" } },
    { key: "subSize", help: "Subtitle size in pixels at 100% text size, 8 to 60.", label: "Subtitle size", kind: "number", not: "text", min: 8, max: 60, at: ".dash-about", css: "font-size", unit: "text" },
    { key: "subColor", help: "The color of the line under the title.", label: "Subtitle color", kind: "color", not: "text", auto: "--muted", at: ".dash-about", css: "color" },
    { key: "footColor", help: "The color of the row count, legend and notes at the bottom of the tile.", label: "Bottom line color", kind: "color", not: "text", auto: "--muted", at: ".dash-foot, .dash-change, .legend, .dash-menu > summary", css: "color" },
    { key: "noFoot", help: "Hides the row count and notes. Warnings about the data still show.", label: "Hide the small line at the bottom", kind: "check", not: "text image" },
  ],
  "Number and arrow": [
    { key: "valueSize", help: "Size of the main number in pixels at 100% text size, 10 to 160.", label: "Number size", kind: "number", min: 10, max: 160, at: ".dash-number > b", css: "font-size", unit: "text" },
    { key: "valueColor", help: "The color of the main number.", label: "Number color", kind: "color", auto: "--ink", at: ".dash-number > b:not([class])", css: "color" },
    { key: "valueByTarget", help: "Colors the number by whether it meets the target.", label: "Color the number by its target", kind: "check" },
    { key: "good", help: "The color of the arrow and change when the value moved the better way.", label: "Arrow and change when better", kind: "color", auto: "--pos-rgb", at: ".dash-good", css: "color" },
    { key: "bad", help: "The color of the arrow and change when the value moved the worse way.", label: "Arrow and change when worse", kind: "color", auto: "--red-text", at: ".dash-poor", css: "color" },
    { key: "same", help: "The color of the change line when the value did not move.", label: "When nothing changed", kind: "color", auto: "--muted", at: ".dash-same", css: "color" },
    { key: "arrows", help: "The symbols that mark a rise or a fall.", label: "Arrow shape", kind: "select", options: [["", "▲ ▼"], ...Object.entries(ARROWS).slice(1).map(([key, pair]) => [key, pair.join(" ").trim() || "No arrow"])] },
    { key: "changeSize", help: "Text size of the change line in pixels at 100% text size, 8 to 60.", label: "Size of the change", kind: "number", min: 8, max: 60, at: ".dash-change", css: "font-size", unit: "text" },
    { key: "versus", help: "The word between the change and the earlier period.", label: "Word before the earlier value", kind: "text", hint: "vs" },
    { key: "noBefore", help: "Hides the earlier period’s value in brackets.", label: "Hide the earlier value", kind: "check" },
    { key: "noChange", help: "Hides the arrow and the change.", label: "Hide the change", kind: "check" },
    { key: "trend", help: "The small chart of earlier periods under the number. It needs at least three periods.", label: "Small trend", kind: "select", options: [["", "Line and area"], ["line", "Line"], ["bars", "Bars"], ["none", "None"]] },
    { key: "trendColor", help: "The color of the small trend chart.", label: "Small trend color", kind: "color", auto: "--single", at: ".dash-number svg", css: "color" },
  ],
  Table: [
    { key: "cellBg", help: "The background color of the table’s rows.", label: "Row background", kind: "color", auto: "--surface", at: "", css: "--table-ground" },
    { key: "cellColor", help: "The text color in the table’s rows.", label: "Row text color", kind: "color", auto: "--ink", at: "", css: "--table-ink" },
    { key: "headBg", help: "The background color behind the column names.", label: "Header background", kind: "color", auto: "--wash", at: "", css: "--table-head" },
    { key: "headWords", help: "The text color of the column names.", label: "Header text color", kind: "color", auto: "--ink-2", at: "", css: "--table-head-ink" },
    { key: "tableLine", help: "The color of the lines between cells.", label: "Cell line color", kind: "color", auto: "--rule", at: "", css: "--table-line" },
    { key: "tableSize", help: "Text size in the table in pixels at 100% text size, 8 to 40.", label: "Table text size", kind: "number", min: 8, max: 40, at: "", css: "--table-size", unit: "text" },
    { key: "rowSpace", help: "How much room each row has.", label: "Row height", kind: "select", options: [["", "Default"], ["standard", "Standard"], ["compact", "Compact"], ["roomy", "Roomy"]] },
    { key: "stripes", help: "Shades every other row, so that long rows are easier to follow.", label: "Stripe every other row", kind: "check", only: "table pivot" },
    { key: "stripeBg", help: "The color of the shaded rows.", label: "Stripe color", kind: "color", only: "table pivot", auto: "--wash", at: "", css: "--table-stripe" },
    { key: "noLines", help: "Removes the lines between rows.", label: "Hide the row lines", kind: "check", at: "", rules: { "--table-rows-line": "transparent" } },
    { key: "plainHeads", help: "Writes column names as words: runs_scored becomes Runs scored.", label: "Column names in plain words", kind: "check", only: "table pivot" },
    { key: "noTotals", help: "Hides the subtotal rows and the All rows line. The All column stays.", label: "Hide the total rows", kind: "check", only: "pivot", at: "", rules: { "--table-totals": "none" } },
  ],
  Words: [
    { key: "textSize", help: "Body text size in pixels at 100% text size, 8 to 72.", label: "Text size", kind: "number", min: 8, max: 72, at: ".dash-text p", css: "font-size", unit: "text" },
    { key: "textColor", help: "The color of the body text.", label: "Text color", kind: "color", auto: "--ink-2", at: ".dash-text p", css: "color" },
    { key: "valign", help: "Where the text sits in the tile: top, middle or bottom.", label: "Place in the tile", kind: "select", options: [["", "Bottom"], ["center", "Middle"], ["flex-start", "Top"]], at: ".dash-body", css: "justify-content" },
  ],
};
// `not` names the kinds of tile that lack what a line is about.
/** Which parts of TILE_STYLE each kind of tile has. */
const STYLED_PARTS = { chart: ["Title and subtitle", "Table", "Card"], number: ["Number and arrow", "Title and subtitle", "Card"], text: ["Words", "Title and subtitle", "Card"], image: ["Title and subtitle", "Card"] };
const TABLE_CHARTS = new Set(["table", "pivot", "corr"]);
/** The height of a row in the Rows table where the tile does not choose the standard one, in pixels. */
const ROW_SPACE = { compact: 22, roomy: 34 };
/** The boxes a tile has: [part, its lines]. */
const styledParts = tile => STYLED_PARTS[tile.kind].filter(part => part !== "Table" || TABLE_CHARTS.has(tile.spec?.chart)).map(part => [part, TILE_STYLE[part].filter(c => !c.not?.includes(tile.kind) && (!c.only || c.only.split(" ").includes(tile.spec?.chart)) && (c.key !== "valueByTarget" || tile.target !== ""))]);
const PAGE_STYLE = {
  "Colors and fonts": [
    { key: "pageBg", help: "The background color of the area behind all tiles.", label: "Page behind the tiles", kind: "color", auto: "--surface", at: "#dash-page", css: "background" },
    { key: "wordFont", help: "The font for text across this dashboard.", label: "Font", kind: "select", options: pageSettings.fontOptions, at: DASH_WORDS, css: "--body", font: true },
    { key: "titleFont", help: "The font for titles across this dashboard.", label: "Font of the titles", kind: "select", options: pageSettings.fontOptions, at: DASH_WORDS, css: "--display", font: true },
  ],
  Spacing: [
    { key: "gap", help: "Space between neighboring tiles, in pixels, 0 to 80.", label: "Space between tiles", kind: "number", min: 0, max: 80 },
    { key: "rowHeight", help: "Height of one grid row in pixels, 30 to 240. Tile heights are counted in these rows.", label: "Height of one row", kind: "number", min: 30, max: 240 },
    { key: "headSpace", help: "Space above and below the dashboard’s title, in pixels, 0 to 120.", label: "Space around the title", kind: "number", min: 0, max: 120, at: ".dash-top", css: "margin-block", unit: "px" },
  ],
  "Title and purpose": [
    { key: "headAlign", help: "Places the dashboard’s title and purpose at the left, center or right.", label: "Alignment", kind: "select", options: ALIGNMENTS, at: ".dash-top", css: "--dash-side" },
    { key: "headSize", help: "Dashboard title size in pixels at 100% text size, 10 to 120.", label: "Title size", kind: "number", min: 10, max: 120, at: ".dash-name", css: "font-size", unit: "text" },
    { key: "headColor", help: "The color of the dashboard’s title.", label: "Title color", kind: "color", auto: "--ink", at: ".dash-name", css: "color" },
    { key: "aboutSize", help: "Size of the purpose line in pixels at 100% text size, 8 to 60.", label: "Purpose size", kind: "number", min: 8, max: 60, at: "#dash-about", css: "font-size", unit: "text" },
    { key: "aboutColor", help: "The color of the purpose line.", label: "Purpose color", kind: "color", auto: "--ink-2", at: "#dash-about", css: "color" },
    { key: "noHead", help: "Hides the dashboard’s title and purpose.", label: "Hide both", kind: "check", at: ".dash-top", rules: { display: "none" } },
  ],
  "Filter bar": [
    { key: "filterBg", help: "The background color of the filter bar.", label: "Background", kind: "color", auto: "--wash", at: ".dash-filters", css: "background" },
    { key: "filterColor", help: "The color of the filter names.", label: "Filter name color", kind: "color", auto: "--ink-2", at: ".dash-filter-name", css: "color" },
    { key: "filterCorner", help: "How rounded the filter bar’s corners are, in pixels, 0 to 60.", label: "Corner rounding", kind: "number", min: 0, max: 60, at: ".dash-filters", css: "border-radius", unit: "px" },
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
/** Words and lines of a table on a background the viewer chose. */
const tableInk = ({ cellBg, headBg }) => ({ ...(cellBg ? { cellColor: paletteOn(cellBg).ink, tableLine: paletteOn(cellBg).grid, stripeBg: paletteOn(cellBg).wash } : {}), ...(headBg ? { headWords: paletteOn(headBg).ink } : {}) });
/** The colors a table takes from a background behind it, where it has none of its own. */
function tableColors(ground) {
  if (!ground) return {};
  const { ink, soft, grid, wash } = paletteOn(ground);
  return { cellBg: ground, cellColor: ink, headBg: wash, headWords: soft, tableLine: grid, stripeBg: wash };
}
/** The background chosen for every card, or the page's where the cards are taken away. */
const sharedGround = style => (style.bare ? style.pageBg : style.bg);
/** The colors the page picks for the dashboard's own words on a background the viewer chose. */
const pageInk = style => ({ ...cleanStyle(inkOn(style.pageBg), PAGE_CONTROLS), ...(style.filterBg ? { filterColor: inkOn(style.filterBg).titleColor } : {}) });
/** The same for what every tile holds. */
const cardInk = style => ({ ...cleanStyle(inkOn(sharedGround(style)), TILE_CONTROLS), ...tableColors(sharedGround(style)), ...tableInk(style) });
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
  const chosen = { ...underStyle(page, tile.kind), ...cleanStyle(tile.style, TILE_CONTROLS) };
  return { ...cleanStyle(inkOn(groundOf(tile, page)), TILE_CONTROLS), ...tableInk(chosen), ...chosen };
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
  if (isObject(raw.formats)) tile.formats = Object.fromEntries(Object.entries(raw.formats).filter(([, format]) => format !== "auto" && Object.hasOwn(NUMBER_FORMATS, format)));
  return tile;
}
/** A dashboard from a file. An error says why it is not one. */
function cleanDashboard(raw) {
  if (!isObject(raw) || typeof raw.name !== "string" || !raw.name.trim() || !Array.isArray(raw.tiles)) throw new Error("this file does not hold a dashboard");
  const tiles = raw.tiles.map(cleanTile).filter(Boolean).slice(0, MAX_TILES);
  const views = (Array.isArray(raw.views) ? raw.views : []).filter(v => isObject(v) && typeof v.name === "string").map(v => ({ name: v.name, filters: cleanFilters(v.filters) }));
  return { ...emptyDashboard(raw.name.trim().slice(0, 80), tiles), about: String(raw.about ?? ""), style: cleanStyle(raw.style, DASHBOARD_CONTROLS), filters: cleanFilters(raw.filters), views };
}

/** The tiles with the one called `id` at place `to`. A tile with a column of its own would stay where it is, so the moved tile and
    those it passes give theirs up: each then follows the one before it. */
function movedTile(tiles, id, to) {
  const from = tiles.findIndex(t => t.id === id), place = between(to, 0, tiles.length - 1);
  if (from < 0 || from === place) return tiles;
  const passed = (t, i) => t.x && i >= Math.min(from, place) && i <= Math.max(from, place);
  return tiles.toSpliced(from, 1).toSpliced(place, 0, tiles[from]).map((t, i) => (passed(t, i) ? { ...t, x: undefined } : t));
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
/** Whether a date box holds a whole date or nothing. While a year is typed it reads 0002, 0020 and 0202 on the way to 2021. */
const isTypedOut = date => date === "" || date >= "1000";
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
  const used = rows => (tile.agg === "count" ? rows : rows.filter(i => finite(cols[tile.column][i]))).length;   // as charts count them
  if (!tile.by) return { value: measured(keep), steps: [], rows: used(keep) };
  const steps = new Map(), month = bucketOf("date", "month"), times = cols[tile.by];
  for (const i of keep) {
    if (!finite(times[i])) continue;
    const step = byRole === "date" ? month(times[i]) : times[i], rows = steps.get(step);
    if (rows) rows.push(i); else steps.set(step, [i]);
  }
  const measuredSteps = [...steps].sort((a, b) => a[0] - b[0]).map(([step, rows]) => ({ step: byRole === "date" ? fmtDate(step, "month") : String(step), value: measured(rows), rows: used(rows) }));
  const last = measuredSteps.at(-1);
  return { value: last?.value ?? null, step: last?.step, before: measuredSteps.at(-2), steps: measuredSteps, rows: last?.rows ?? 0 };
}
/** Whether `value` reaches `target`, when lower or higher is better; null without a target. */
const meetsTarget = (value, { target, better }) => (target === "" || target === undefined || !finite(value) ? null : better === "lower" ? value <= Number(target) : value >= Number(target));

/** The grid is made of rows this many pixels tall, so that a tile can be as tall as its words need. */
const FINE_ROW = 4;
/** The height of a row and the space between tiles where the dashboard chooses none, in pixels. */
const ROW_HEIGHT = 76, TILE_GAP = 12;
/** One row and the space under it, in fine rows. */
const rowSteps = (style, scale) => Math.max(1, Math.round(((style?.rowHeight ?? ROW_HEIGHT) * scale + (style?.gap ?? TILE_GAP)) / FINE_ROW));
/** The heights of tiles, each { start, tall, missing } in fine rows, when some lack height for their words. The row such a tile
    starts in gets higher for every tile that crosses it, so that tiles stay beside and under the ones they were. */
function stretchedRows(tiles) {
  const more = new Map();
  for (const { start, missing } of tiles) more.set(start, Math.max(missing, more.get(start) ?? 0));
  return tiles.map(({ start, tall }) => [...more].reduce((sum, [row, rows]) => (row >= start && row < start + tall ? sum + rows : sum), tall));
}
