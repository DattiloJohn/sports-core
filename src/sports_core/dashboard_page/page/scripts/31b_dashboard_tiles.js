/* Draws a dashboard: its tiles, the filters over them, and what happens when a chart is clicked or dragged across. */
// ---------------------------------------------------------------- drawing a dashboard
// What is chosen while looking (filters, clicked bars, drilled levels) belongs to this visit. Only editing changes the stored one.
const dash = {
  name: "", view: "", editing: false, stale: false,
  selected: "",        // the tile the Format panel is about; "" is the whole dashboard
  cards: new Map(),    // tile id -> what is on the page for it
  filters: [],         // the dashboard's filters with the values chosen now
  picked: new Map(),   // tile id -> the filters made by clicking or dragging on it
  drilled: new Map(),  // tile id -> for each level above the one on show, the filters that opened it
  past: [], future: [],   // for Undo and Redo
  ready: null,         // the page's ready-made dashboards, made when first asked for
  style: {},           // the open dashboard's style
  removed: null,       // the dashboard deleted last, for its Undo
  changing: null,      // { name, id }: the tile being changed on the Explorer
};
const dashNote = html => { $("dash-note").innerHTML = html; };
const readyOnes = () => (dash.ready ??= SETTINGS.ready_dashboards().map(readyDashboard).filter(Boolean));
/** The stored dashboards, and the page's ready-made ones that the viewer has not changed. */
const allDashboards = () => { const own = localDashboards(); return [...own, ...readyOnes().filter(r => !own.some(e => e.name === r.name))]; };
const openDashboard = () => allDashboards().find(e => e.name === dash.name);
/** The filters "Reset" goes back to: those the dashboard starts with. While editing, the ones on show are those. */
const firstFilters = () => (dash.editing ? [] : openDashboard()?.filters.filter(filterIsSet) ?? []);
const tileTable = tile => (tile.kind === "number" ? tile.table : tile.spec?.table);
/** Every column of the tables behind the tiles, once: { name, role, tiles, table }. */
function dashboardColumns(tiles) {
  const found = new Map();
  for (const tile of tiles) for (const { name, role } of TABLES.get(tileTable(tile))?.columns ?? []) {
    const key = `${name}|${role}`, entry = found.get(key);
    if (entry) entry.tiles++; else found.set(key, { name, role, tiles: 1, table: tileTable(tile) });
  }
  return [...found.values()].sort((a, b) => b.tiles - a.tiles || a.name.localeCompare(b.name));
}

/** The filters on a tile from the dashboard and from the other tiles, split by whether its table has the column. */
function filtersOn(tile) {
  if (tile.fixed || !tileTable(tile)) return { used: [], unused: [] };
  const others = [...dash.picked].filter(([id]) => id !== tile.id).flatMap(([, list]) => list);
  return filtersFor(TABLES.get(tileTable(tile))?.columns ?? [], [...dash.filters, ...others].filter(f => !tile.ignores?.includes(f.column)));
}
/** What stands out in a tile's bars: the one clicked, or the dashboard's one value of a column the tile shows all of. */
const chosenOn = tile => dash.picked.get(tile.id)?.[0] ?? dash.filters.find(f => f.one && filterIsSet(f) && tile.ignores?.includes(f.column) && f.column === tile.spec?.fields.x);
/** The chart style a tile has without choosing one: the dashboard's, readable on what is behind it. */
const chartUnder = tile => cleanStyle({ ...inkOn(groundOf(tile, dash.style)), font: dash.style.wordFont, ...dash.style }, CHART_STYLE);
/** A tile's chart as it is drawn: at the level drilled to, one chart, from a sample of the points. */
function tileSpec(tile) {
  const spec = drilledSpec(tile), look = { ...chartUnder(tile), ...spec.opts.look };   // the dashboard's colors, under the chart's own
  const { rowSpace, tableSize, plainHeads } = tileStyle(tile, dash.style);
  spec.opts = { ...spec.opts, table: { row: ROW_SPACE[rowSpace], size: tableSize, plain: plainHeads, formats: tile.formats ?? {} }, look: Object.keys(look).length ? look : null, theme: { ...themeOn(groundOf(tile, dash.style)), ...(dash.style.wordFont ? { "--body": pageSettings.useFont(dash.style.wordFont) } : {}) }, facet: "", playBy: "", style: spec.opts.style === "canvas" ? "points" : spec.opts.style ?? "points" };
  return spec;
}
/** A tile's chart at the level drilled to, with its own style and none of the dashboard's. */
function drilledSpec(tile) {
  const spec = structuredClone(tile.spec), above = dash.drilled.get(tile.id) ?? [];
  if (above.length) spec.fields[drillField(spec)] = tile.drill[above.length - 1];
  if (above.length && spec.chart === "pivot") spec.fields.r2 = "";
  spec.filters = [...spec.filters, ...above.flat()];
  return spec;
}

const DRAW_TILE = {
  async chart(card, used, wanted) {
    const { tile, surf } = card, spec = tileSpec(tile), { opts } = tile.spec;
    if (!CHARTS[spec.chart]) throw new ChartMessage(`this page has no “${spec.chart}” chart.`);
    const details = rowDetails(tile), hint = details.length ? `click a row for ${details.map(d => d.title.toLowerCase()).join(" and ")}` : "";
    surf.grid.classList.toggle("opens", !!hint);   // the table marks its rows as it is drawn
    surf.grid.title = hint;
    const out = await drawSpec(spec, surf, { extraFilters: used, wanted, admit: (table, names) => admitCard(dash.cards, card, table, names) });
    if (!out) return null;
    if (opts.facet || opts.playBy) out.note += " · drawn as one chart: panels and play are on the Explorer";
    const chosen = chosenOn(tile);
    if (surf.chart && PICKABLE.has(spec.chart) && chosen?.column === spec.fields.x) fadeOthers(surf.chart, String(chosen.values?.[0] ?? chosen.min));
    const opens = spec.chart === "pivot" && opensFurther(tile);
    surf.heat.classList.toggle("opens", opens);
    for (const row of surf.heat.querySelectorAll("tr[data-keys]")) if (opens) row.tabIndex = 0;
    if (opens) out.note += " · click a row to break it down";
    if (hint) out.note += ` · ${hint}`;
    surf.canvas.setAttribute("role", "img"); surf.canvas.setAttribute("aria-label", out.title);
    return out;
  },
  async number(card, used, wanted) {
    if (card.tile.agg !== "count" && !card.tile.column) throw new ChartMessage("choose the column to measure.");
    const { tile, surf } = card, table = TABLES.get(tile.table), names = [...new Set([tile.agg === "count" ? "" : tile.column, tile.by, ...used.map(f => f.column)].filter(Boolean))];
    const gone = names.find(name => !table.columns.some(c => c.name === name));
    if (gone) throw new ChartMessage(`${gone} is no longer a column of ${tile.table}.`);
    admitCard(dash.cards, card, table, names);
    const cols = await loadColumns(table, names);
    if (!wanted()) return null;
    const { keep } = withSpec({ table: tile.table, chart: "table", fields: {}, filters: untilStep(used, tile.by), opts: {} }, surf, () => rowMask(cols, table.rows));
    const found = numberOf(tile, cols, keep, table.columns.find(c => c.name === tile.by)?.role);
    card.body.innerHTML = numberHtml(tile, found, tileStyle(tile, dash.style));
    return { title: tile.title || numberTitle(tile), note: `${counted(found.rows, "row")}${found.step ? ` in ${found.step}` : ""}`,
      table: () => (tile.by ? { head: [tile.by, "value", "n"], rows: found.steps.map(s => [s.step, s.value, s.rows]) } : { head: ["value", "n"], rows: [[found.value, found.rows]] }) };
  },
  async text({ tile, body }) {
    if (!body.contains(document.activeElement)) body.innerHTML = textHtml(tile.text);   // words being typed stay
    return { title: "" };
  },
  async image({ tile, body }) {
    if (!IMAGE_SOURCE.test(tile.src)) throw new ChartMessage("choose a picture in the Format panel.");
    body.innerHTML = `<img class="dash-image" src="${esc(tile.src)}" alt="${esc(tile.alt)}">`;
    body.firstChild.style.objectFit = tile.fit;
    return { title: tile.title };
  },
};
const numberTitle = tile => (tile.agg === "count" ? `Rows of ${tile.table}` : `${AGGREGATIONS[tile.agg].label} of ${tile.column}`);
/** A number tile: the value, how it changed, whether it meets its target, and its earlier steps; `style` is the tile's. */
function numberHtml(tile, { value, before, steps }, style = {}) {
  const write = v => `${tile.prefix ?? ""}${formatNumber(v, tile.format)}${tile.suffix ?? ""}`, points = v => (tile.format === "percent" ? `${formatNumber(100 * v, "one")} points` : write(v)), met = meetsTarget(value, tile), lines = [];
  if (!style.noChange && before && finite(value) && finite(before.value)) {
    const change = value - before.value, better = (change > 0) === (tile.better !== "lower"), [up, down] = ARROWS[style.arrows] ?? ARROWS.triangles;
    const [mark, title] = !change ? ["dash-same", "The same"] : better ? ["dash-good", "Better"] : ["dash-poor", "Worse"];
    lines.push(`<span class="${mark}" title="${title}">${change ? `${change > 0 ? `${up} +` : `${down} −`}${esc(points(Math.abs(change)))}` : "="}</span> ${esc(style.versus || "vs")} ${esc(before.step)}${style.noBefore ? "" : ` (${esc(write(before.value))})`}`);
  }
  if (met !== null) lines.push(`<span class="${met ? "dash-good" : "dash-poor"}">${met ? "✓ meets" : "✗ misses"} the target</span> of ${esc(write(Number(tile.target)))}`);
  const colored = style.valueByTarget && met !== null ? ` class="${met ? "dash-good" : "dash-poor"}"` : "";
  return `<div class="dash-number"><b${colored}>${esc(write(value))}</b>${lines.map(line => `<div class="table-meta dash-change">${line}</div>`).join("")}${stepsLine(steps.map(s => s.value), style.trend)}</div>`;
}
function stepsLine(values, drawn = "area") {
  const known = values.filter(finite);
  if (known.length < 3 || drawn === "none") return "";
  const lo = Math.min(...known), span = Math.max(...known) - lo || 1, wide = 100 / values.length;
  const points = values.flatMap((v, i) => (finite(v) ? [[drawn === "bars" ? i * wide : 100 * i / (values.length - 1), 30 - 28 * (v - lo) / span]] : [])), line = points.map(p => p.join(",")).join(" ");
  const shapes = drawn === "bars" ? points.map(([x, y]) => `<rect x="${x + wide * 0.1}" y="${y}" width="${wide * 0.8}" height="${32 - y}"/>`).join("")
    : `${drawn === "area" ? `<polygon points="0,32 ${line} 100,32"/>` : ""}<polyline points="${line}"/>`;
  return `<svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">${shapes}</svg>`;
}
/** A text's lines: "# " starts a heading, "## " a smaller one, "- " a list line, "---" is a rule; **bold**, *slanted*, [words](https://address). */
function textHtml(text) {
  const line = raw => {
    if (/^-{3,}$/.test(raw.trim())) return "<hr>";
    const words = esc(raw).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const heading = raw.match(/^(#+) /), tag = heading?.[1].length === 1 ? "h2" : "h4";
    return heading ? `<${tag}>${words.replace(/^#+ /, "")}</${tag}>` : `<p>${words.replace(/^- /, "• ")}</p>`;
  };
  return `<div class="dash-text">${text.split("\n").filter(l => l.trim()).map(line).join("")}</div>`;
}

// ---- style and place
/** Puts a style on `root` and what is in it. What the style leaves out goes back to the theme's. */
function putStyle(root, controls, style) {
  const parts = at => (at === "" ? [root] : [...root.querySelectorAll(at)]), styled = controls.filter(c => c.css || c.rules);
  for (const c of styled) for (const part of parts(c.at)) for (const property of c.css ? [c.css] : Object.keys(c.rules)) part.style.removeProperty(property);
  for (const c of styled) {
    const value = style[c.key]; if (value === undefined || value === false) continue;
    const written = c.font ? pageSettings.useFont(value) : c.unit === "text" ? `calc(${value}px * var(--text-scale))` : c.unit ? `${value}px` : value;
    for (const part of parts(c.at)) for (const [property, v] of Object.entries(c.rules ?? { [c.css]: written })) part.style.setProperty(property, v);
  }
}
function putPageStyle(style = dash.style) {
  const panel = $("dashboard-panel");
  putStyle(panel, PAGE_CONTROLS, { ...pageInk(style), ...style });
  $("dash-page").classList.toggle("dash-painted", !!style.pageBg);
  $("dash-grid").style.setProperty("--dash-gap", `${style.gap ?? TILE_GAP}px`);
}
function putTileStyle({ tile, node, out }, style = tileStyle(tile, dash.style)) {
  for (const name of Object.keys(themeOn("#ffffff"))) node.style.removeProperty(name);
  for (const [name, color] of Object.entries(themeOn(groundOf(tile, dash.style)))) node.style.setProperty(name, color);
  putStyle(node, TILE_CONTROLS, style);
  node.dataset.rows = style.rowSpace ?? "";
  node.toggleAttribute("data-striped", !!style.stripes);
  node.classList.toggle("dash-filled", tile.kind === "text" && !!style.bg);
  node.querySelector(".dash-foot").hidden = !!style.noFoot && !out?.mustSay;
}
/** How many fine rows a number or text lacks for its words. */
function missingRows({ tile, node, body }) {
  const words = ["number", "text"].includes(tile.kind) && body.firstElementChild; if (!words) return 0;
  const missing = Math.max(0, words.scrollHeight - body.clientHeight) + Math.max(0, node.scrollHeight - node.clientHeight);
  return missing > 1 ? Math.ceil(missing / FINE_ROW) : 0;
}
/** Gives every tile its place, and more height where words need it: nothing on a number or text is ever cut off.
    Words wrap differently when the page gets narrower or a font arrives. */
function placeTiles() {
  const steps = rowSteps(dash.style, pageSettings.scale()), cards = [...dash.cards.values()];
  const setTall = tall => cards.forEach(({ node }, i) => node.style.setProperty("--tall", tall[i]));
  for (const { tile, node } of cards) { node.style.setProperty("--wide", tile.w); node.style.setProperty("--from", tile.x ? Math.min(tile.x, TILE_COLUMNS + 1 - tile.w) : "auto"); }
  setTall(cards.map(({ tile }) => tile.h * steps));
  setTall(stretchedRows(cards.map(card => ({ start: Math.round(card.node.offsetTop / FINE_ROW), tall: card.tile.h * steps, missing: missingRows(card) }))));
}

/** Gives a tile's chart the size of its tile now, for when Chart.js cannot see it: around printing. */
const fitChart = ({ surf }) => surf.chart?.resize(surf.box.clientWidth, surf.box.clientHeight);
/** Draws one tile. A newer drawing of the same tile, or its removal, overtakes this one. */
async function drawTile(card) {
  const turn = ++card.turn, wanted = () => turn === card.turn, { tile, surf } = card, table = tileTable(tile);
  card.shown = tileState(tile);
  const { used, unused } = filtersOn(tile);
  let out;
  try {
    if (table && !TABLES.has(table)) throw new ChartMessage(`${table} is not on this page. ${table.startsWith("model.") ? "Joined tables are kept in the browser they were made in." : ""}`);
    out = await DRAW_TILE[tile.kind](card, used, wanted);
    if (!wanted()) return;
    // paper turns a dark page light, which draws it again there, where Chart.js takes the made-smaller size for the real one
    if (matchMedia("print").matches) fitChart(card);
  } catch (error) {
    if (!wanted()) return;
    if (!(error instanceof ChartMessage)) console.error(error);
    disposeSurface(surf); surf.box.hidden = surf.heat.hidden = surf.grid.hidden = true;
    if (tile.kind !== "chart") card.body.innerHTML = "";
    out = { title: tile.title || (tile.kind === "chart" && lookOf(tile.spec).title) || "No chart", note: `Not drawn: ${error.message || error}`, mustSay: true };
  }
  card.out = out;
  out.mustSay ||= unused.length > 0 || dash.picked.has(tile.id) || dash.drilled.has(tile.id);
  card.node.setAttribute("aria-label", out.title || "Text");
  for (const [what, words] of [["h3", out.title], [".dash-about", tile.about ?? ""]]) {
    const node = card.node.querySelector(what);
    if (node !== document.activeElement) node.textContent = words;
  }
  renderLegend(out.legend, card.legend);
  const picked = dash.picked.get(tile.id) ?? [], above = dash.drilled.get(tile.id) ?? [];
  const said = [unused.length ? `not filtered by ${unused.map(filterName).join(", ")}: its table has no such column` : "", out.note || ""].filter(Boolean);
  card.foot.innerHTML = (above.length ? `<button type="button" class="link" data-do="up">↑ Back up</button> ${esc(above.map(level => level.map(describeFilter).join(" and ")).join(" › "))} · ` : "")
    + (picked.length ? `<b>${esc(picked.map(describeFilter).join(" and "))}</b> filters the other tiles <button type="button" class="link" data-do="unpick">Clear</button> · ` : "") + esc(said.join(" · "));
  offerTyping(); putTileStyle(card); placeTiles();
  if (dash.editing && [tile.id, ""].includes(dash.selected)) renderFormat();   // its axes and lines are known now
}
/** Everything a tile's drawing depends on: it is drawn again when this changes. */
const tileState = tile => JSON.stringify([tile, dash.style, filtersOn(tile), chosenOn(tile), dash.picked.get(tile.id), dash.drilled.get(tile.id)]);

function makeTileCard(tile) {
  const node = document.createElement("article");
  node.className = `card dash-tile dash-is-${tile.kind}`; node.dataset.id = tile.id;
  node.innerHTML = `<div class="dash-head"><button type="button" class="dash-grip" title="Drag to move. With the keyboard: arrows move, Shift and arrows resize." aria-label="Move or resize this tile with the arrow keys">⠿</button><div class="dash-words"><h3></h3><p class="dash-about" hidden></p></div>
    <details class="dash-menu"><summary aria-label="What to do with this tile">⋯</summary><div></div></details></div>
    <div class="dash-tools" role="toolbar" aria-label="Change this tile">${tile.kind === "chart" ? `<button type="button" data-do="change">Change data</button>` : ""}<button type="button" data-do="copy">Duplicate</button><button type="button" data-do="delete">Delete</button></div>
    <div class="dash-body"></div><div class="legend" hidden></div><div class="table-meta dash-foot"></div><span class="dash-resize" title="Drag to resize"></span>`;
  const [body, legend, foot] = [".dash-body", ".legend", ".dash-foot"].map(what => node.querySelector(what));
  const surf = makeSurface(tile.kind === "chart" ? body : document.createElement("div"), "dash-box");
  surf.height = () => Math.max(160, body.clientHeight - chartPx(30));   // an SVG chart leaves room for its scale
  const card = { tile, node, body, legend, foot, surf, turn: 0, shown: "", out: null };
  if (tile.kind === "chart") listenToChart(card);
  return card;
}
/** Brings the page in line with the open dashboard: only tiles that changed are drawn again. */
function renderTiles() {
  const open = openDashboard(), tiles = open?.tiles ?? [], grid = $("dash-grid");
  dash.style = cleanStyle(open?.style, DASHBOARD_CONTROLS);
  for (const [id, card] of dash.cards) if (!tiles.some(t => t.id === id)) {
    card.turn++; disposeSurface(card.surf); card.node.remove(); dash.cards.delete(id); dash.picked.delete(id); dash.drilled.delete(id);
  }
  grid.classList.toggle("dash-editing", dash.editing);
  tiles.forEach((tile, place) => {
    const card = dash.cards.get(tile.id) ?? makeTileCard(tile);
    dash.cards.set(tile.id, card); card.tile = tile;
    card.node.classList.toggle("selected", dash.editing && dash.selected === tile.id);
    card.node.querySelector(".dash-grip").hidden = card.node.querySelector(".dash-resize").hidden = !dash.editing;
    if (grid.children[place] !== card.node) grid.insertBefore(card.node, grid.children[place] ?? null);
  });
  putPageStyle(); placeTiles();
  for (const card of dash.cards.values()) if (dash.stale || card.shown !== tileState(card.tile)) drawTile(card);
  dash.stale = false;
}

// ---- clicking and dragging on a chart
const PICKABLE = new Set(["bar", "box", "stacked", "stacked100", "lollipop", "waterfall", "pareto", "combo", "pie", "donut", "polar", "funnel", "pyramid", "dumbbell", "bullet"]);
/** What the project lists under a row of this table tile, from the tables the page has. Nothing while editing. */
const rowDetails = tile => (dash.editing || tile.spec?.chart !== "table" ? [] : (SETTINGS.row_details[tile.spec.table] ?? []).filter(d => TABLES.has(d.table)));
/** A table's rows are cells of their own, so the whole row is lit by hand. A click, or Enter, lists what is under it. */
function listenToRows(card) {
  const { grid } = card.surf;
  const rowOf = target => (grid.classList.contains("opens") ? target.closest(".gc[data-row]")?.dataset.row : undefined);
  const light = row => grid.querySelectorAll(".gc[data-row]").forEach(cell => cell.classList.toggle("lit", cell.dataset.row === row));
  for (const type of ["pointerover", "focusin"]) grid.addEventListener(type, e => light(rowOf(e.target)));
  grid.addEventListener("pointerleave", () => light());
  const list = row => showRowDetails(card, Number(row)).catch(error => dashNote(esc(error.message)));
  grid.addEventListener("click", e => { if (rowOf(e.target) !== undefined) list(rowOf(e.target)); });
  grid.addEventListener("keydown", e => {
    const row = rowOf(e.target), step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (row === undefined || (!step && e.key !== "Enter")) return;
    e.preventDefault();
    if (!step) return list(row);
    const firsts = [...grid.querySelectorAll(".gc[tabindex]")];
    firsts[firsts.indexOf(e.target) + step]?.focus();
  });
}
function listenToChart(card) {
  const { canvas } = card.surf;
  listenToRows(card);
  let from = null;
  canvas.addEventListener("pointerdown", e => { from = [e.clientX, e.clientY]; });
  canvas.addEventListener("click", e => {
    if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5) return;   // the end of a drag
    pickCategory(card, e).catch(error => dashNote(esc(error.message)));
  });
  for (const type of ["click", "keydown"]) card.surf.heat.addEventListener(type, e => {
    const row = e.target.closest("tr[data-keys]");
    if (row && (type === "click" || e.key === "Enter")) openRow(card, JSON.parse(row.dataset.keys)).catch(error => dashNote(esc(error.message)));
  });
  attachBrush(canvas, () => (dash.editing ? null : card.surf.chart), found => pick(card.tile.id, found.map(f => ({ ...f, role: TABLES.get(card.tile.spec.table).columns.find(c => c.name === f.column)?.role }))));
}
/** Leaves only the chosen category in its color. */
function fadeOthers(chart, label) {
  for (const set of chart.data.datasets) {
    const color = i => (Array.isArray(set.backgroundColor) ? set.backgroundColor[i] : set.backgroundColor), colors = chart.data.labels.map((_, i) => color(i));
    set.backgroundColor = chart.data.labels.map((l, i) => (String(l) === label ? colors[i] : alpha(token("--muted"), 0.35)));
  }
  chart.update("none");
}
function pick(id, filters) {
  if (JSON.stringify(dash.picked.get(id)) === JSON.stringify(filters)) dash.picked.delete(id); else dash.picked.set(id, filters);   // the same bar again: clear
  renderFilterBar(); renderTiles();
}
/** The field a level of drill-down replaces: a pivot's rows, a chart's categories. None where a click cannot drill. */
const drillField = spec => (spec.chart === "pivot" ? "r1" : PICKABLE.has(spec.chart) ? "x" : null);
/** Whether a click still has a level to open. */
const opensFurther = tile => !dash.editing && (dash.drilled.get(tile.id)?.length ?? 0) < (tile.drill?.length ?? 0);
function drillInto(id, level) {
  dash.picked.delete(id); dash.drilled.set(id, [...(dash.drilled.get(id) ?? []), level]);
  renderFilterBar(); renderTiles();
}
/** A click on a pivot's row: the rows behind it, broken down by the next column. `keys` are [column, value] pairs. */
async function openRow(card, keys) {
  const { tile } = card, spec = tileSpec(tile);
  // a second click on a table not yet drawn again names columns that are no longer its rows
  if (!opensFurther(tile) || keys.some(([name], i) => name !== spec.fields[i ? "r2" : "r1"])) return;
  const table = TABLES.get(spec.table), cols = await loadColumns(table, keys.map(([name]) => name));
  const level = keys.map(([name, label]) => filterForLabel(table.columns.find(c => c.name === name), cols[name], label));
  if (level.includes(null)) { dashNote("A row of missing values cannot be opened."); return; }
  drillInto(tile.id, level);
}
/** A click on a bar or slice: the next level when the tile has one, otherwise a filter for the other tiles. */
async function pickCategory(card, event) {
  const { tile } = card, chart = card.surf.chart, spec = tileSpec(tile);
  if (dash.editing || !chart || !PICKABLE.has(spec.chart) || !spec.fields.x) return;
  const [hit] = chart.getElementsAtEventForMode(event, "nearest", { intersect: true }, false);
  if (!hit) return;
  const table = TABLES.get(spec.table), column = table.columns.find(c => c.name === spec.fields.x), label = String(chart.data.labels[hit.index]);
  const found = filterForLabel(column, (await loadColumns(table, [column.name]))[column.name], label);
  if (!found) { dashNote(`“${esc(label)}” is not one value of ${esc(column.name)}, so it cannot be chosen.`); return; }
  if (opensFurther(tile)) drillInto(tile.id, [found]);
  else if (dash.filters.some(f => f.one && sameColumn(f, found))) setFilters(dash.filters.map(f => (sameColumn(f, found) ? { ...f, ...found } : f)));   // the menu over the tiles follows
  else pick(tile.id, [found]);
}

// ---- the filters over all tiles
const tileValues = ({ table, name }) => cached(`dash-values|${table}|${name}`, async () => {
  const values = (await loadColumns(TABLES.get(table), [name]))[name];
  return [...new Set(values.filter(v => v !== null))].sort(compareKeys);
});
const VALUES_SHOWN = 200;
const rangeValue = ({ dataset: { range, end } }) => dash.filters[Number(range)]?.[end] ?? "";
/** Shows the filters. The boxes on the page stay while the same filters are on show, so the one being typed in keeps the keyboard. */
function renderFilterBar() {
  const picked = [...dash.picked.values()].flat(), bar = $("dash-filters");
  const html = dash.filters.map((f, i) => {
    const remove = dash.editing ? `<button type="button" class="link" data-unfilter="${i}" aria-label="Remove the filter ${esc(f.column)}">✕</button><button type="button" class="link" data-filter-look="${i}" aria-label="Name the filter ${esc(f.column)}">Change</button>` : "";
    const name = `<span class="dash-filter-name">${esc(filterName(f))}</span>`;
    if (f.one) return `<div class="dash-filter">${name}<select data-one="${i}" aria-label="${esc(filterName(f))}"></select>${remove}</div>`;
    if (f.role === "category") return `<div class="dash-filter">${name}<details class="dash-values" data-values="${i}"><summary><b>${f.values?.length ? esc(f.values.length > 2 ? `${f.values.length} chosen` : f.values.join(", ")) : "all"}</b></summary><div></div></details>${remove}</div>`;
    const box = (end, word) => `<input type="${f.role === "date" ? "date" : "number"}" step="any" data-range="${i}" data-end="${end}" placeholder="${word}" aria-label="${esc(f.column)} ${word}">`;
    return `<div class="dash-filter">${name}${box("min", "from")}–${box("max", "to")}${remove}</div>`;
  }).join("");
  const clear = (picked.length || firstFilters().length || dash.filters.some(filterIsSet) ? `<button type="button" class="ghost" id="dash-clear">${firstFilters().length ? "Reset" : "Clear"} ${picked.length ? "filters and choices" : "filters"}</button>` : "");
  if (bar.dataset.html !== html) bar.innerHTML = bar.dataset.html = html;
  bar.querySelector("#dash-clear")?.remove();
  bar.insertAdjacentHTML("beforeend", clear);
  for (const input of bar.querySelectorAll("[data-range]")) if (input !== document.activeElement) input.value = rangeValue(input);
  for (const select of bar.querySelectorAll("[data-one]")) fillOne(select).catch(error => dashNote(esc(error.message)));
}
const filterSource = filter => dashboardColumns(openDashboard()?.tiles ?? []).find(c => c.name === filter.column && c.role === filter.role);
/** Fills the menu of a filter that takes one value; numbers such as years start with the highest. */
async function fillOne(select) {
  const filter = dash.filters[Number(select.dataset.one)], source = filterSource(filter), chosen = String(filter.values?.[0] ?? filter.min ?? "");
  if (select.value !== chosen || !select.options.length) select.innerHTML = dashOptions([[chosen, chosen || "All"]], chosen);   // until its values are read
  if (!source) return;
  const write = v => (filter.role === "date" ? fmtDate(v) : String(v)), values = await tileValues(source);
  select.innerHTML = dashOptions([["", "All"], ...(filter.role === "category" ? values : values.toReversed()).map(v => [write(v), write(v)])], chosen);
}
/** A filter with one value chosen, or none for "". */
const oneValue = ({ values, min, max, ...filter }, value) => ({ ...filter, ...(value === "" ? {} : filter.role === "category" ? { values: [value] } : { min: filter.role === "date" ? value : Number(value), max: filter.role === "date" ? value : Number(value) }) });
/** Fills the list of a text filter, with what is ticked first; long lists show the matches of the search. Without a `search` the
    list has just been opened, and starts from the filter's own values. */
async function fillValues(details, search) {
  const place = Number(details.dataset.values), filter = dash.filters[place], box = details.querySelector("div");
  const source = filterSource(filter);
  if (!source) { box.textContent = "No tile has this column any more."; return; }
  const all = await tileValues(source);
  if (search === undefined) { details.ticked = new Set(filter.values); box.innerHTML = ""; }
  const chosen = details.ticked, typed = (search ?? "").toLowerCase();
  if (!box.querySelector("input[type=search]")) box.innerHTML = `<input type="search" placeholder="Search values" aria-label="Search the values of ${esc(filter.column)}"><div class="dash-list"></div><button type="button" class="primary" data-apply="${place}">Apply</button>`;
  for (const { value, checked } of box.querySelectorAll(".dash-list input")) chosen[checked ? "add" : "delete"](value);
  const matches = all.filter(v => String(v).toLowerCase().includes(typed) && !chosen.has(v)), left = VALUES_SHOWN - chosen.size;
  box.querySelector(".dash-list").innerHTML = [...chosen, ...matches.slice(0, Math.max(0, left))].map(v => `<label class="check"><input type="checkbox" value="${esc(v)}"${chosen.has(v) ? " checked" : ""}>${esc(v)}</label>`).join("")
    + (matches.length > left ? `<span class="table-meta">${(matches.length - Math.max(0, left)).toLocaleString()} more: search for them</span>` : "");
}

/** Draws the whole tab again: after a change of theme, font or text size. A hidden tab waits until it is opened. */
function redrawDashboard() {
  dash.stale = true;
  if (tabs.isOpen("dashboard")) renderTiles();
}
afterRedraw.push(redrawDashboard);
