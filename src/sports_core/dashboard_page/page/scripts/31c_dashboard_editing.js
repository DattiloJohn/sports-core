/* The Dashboard tab's buttons: making, changing, saving, sharing and printing a dashboard. */
// ---------------------------------------------------------------- changing a dashboard
const DASH_FULL = "Not saved: this browser’s storage is full. Delete a dashboard, a saved chart or the query history.";
/** Stores `after` in place of the open dashboard (or beside the others, when `before` is null) and shows it. */
function storeDashboard(before, after) {
  const others = localDashboards().filter(e => e.name !== before?.name);
  if (!writeDashboards([...others, { ...after, ready: undefined, at: new Date().toISOString() }])) { dashNote(DASH_FULL); return false; }
  dash.name = after.name;
  return true;
}
/** Every edit goes through here: `edit` gets a copy of the open dashboard and changes it. */
function changeDashboard(edit) {
  const before = openDashboard(); if (!before) return false;
  const after = structuredClone(before);
  edit(after);
  if (!storeDashboard(before, after)) return false;
  dash.past.push(before); dash.future = [];
  dashNote("");
  showDashboard();
  return true;
}
const changeTile = (id, edit) => changeDashboard(d => { d.tiles = d.tiles.map(t => (t.id === id ? edit(t) : t)); });
function stepBack(from, to) {
  const now = openDashboard(), then = from.pop();
  if (!now || !then) return;
  if (!storeDashboard(now, then)) { from.push(then); return; }
  to.push(now);
  dash.filters = withValues(then.filters, dash.filters);
  history.replaceState(null, "", dashAddress());   // a step may bring back another name
  showDashboard();
}
function addTiles(tiles) {
  const room = MAX_TILES - openDashboard().tiles.length;
  dash.editing = true;
  if (changeDashboard(d => { d.tiles.push(...tiles.slice(0, room)); }) && tiles.length > room) dashNote(`A dashboard holds ${MAX_TILES} tiles: ${tiles.length - room} not added.`);
  selectTile(openDashboard().tiles.at(-1).id);
}

// ---- which dashboard is open
const dashAddress = () => (dash.name ? `#dashboard=${encodeURIComponent(dash.name)}${dash.view ? `&view=${encodeURIComponent(dash.view)}` : ""}` : "");
/** Opens a dashboard at its own filters, or at those of one of its views. */
function chooseDashboard(name, view = "") {
  const list = allDashboards(), found = list.find(e => e.name === name) ?? readyOnes()[0] ?? list.toSorted((a, b) => a.name.localeCompare(b.name))[0];
  const chosen = found?.views.find(v => v.name === view);
  Object.assign(dash, { name: found?.name ?? "", view: chosen?.name ?? "", editing: dash.editing && !!found, past: [], future: [],
    filters: found ? withValues(found.filters, chosen ? chosen.filters : found.filters) : [], selected: "" });
  dash.picked.clear(); dash.drilled.clear();
  dashNote(name && name !== found?.name ? `There is no dashboard “${esc(name)}” here.` : "");
  if (tabs.isOpen("dashboard")) { history.replaceState(null, "", dashAddress() || "#tab=dashboard"); showDashboard(); }
}
/** The stored list changed elsewhere: another window, or the store. */
function reloadDashboard() {
  if (!openDashboard()) { chooseDashboard(dash.name); return; }
  dash.past = []; dash.future = [];   // an Undo would take the other window's change back too
  dash.filters = withValues(openDashboard().filters, dash.filters);
  if (tabs.isOpen("dashboard")) showDashboard();
}
function showDashboard() {
  const open = openDashboard(), names = allDashboards().map(e => e.name).sort((a, b) => a.localeCompare(b));
  const button = (what, label, more = "") => `<button type="button" class="ghost" data-dash="${what}" ${more}>${label}</button>`;
  const options = (list, chosen) => list.map(n => `<option${n === chosen ? " selected" : ""}>${esc(n)}</option>`).join("");
  const put = (id, html) => { const node = $(id); if (node.dataset.html !== html) node.innerHTML = node.dataset.html = html; };
  put("dash-bar", (names.length ? `<select id="dash-choose" aria-label="Dashboard">${options(names, dash.name)}</select>` : "") + button("new", "New dashboard")
    + (open?.views.length ? `<select id="dash-view" aria-label="View"><option value="">The dashboard’s own filters</option>${options(open.views.map(v => v.name), dash.view)}</select>` : "")
    + (open ? `<span class="dash-space"></span>${button("edit", dash.editing ? "Done editing" : "Edit", `aria-pressed="${dash.editing}"`)}`
      + (dash.editing ? button("undo", "Undo") + button("redo", "Redo") : "")
      : "")
    + `<details class="dash-menu"><summary aria-label="More">⋯</summary><div>${[...(open ? [["full", "Full screen"], ["print", "Print or PDF"], ["rename", "Name and purpose"], ["copy", "Duplicate"], ["link", "Copy its link"], ["save", "Save as a file"]] : []), ["load", "Open a file"],
      ...(open && !open.ready ? [["delete", readyOnes().some(r => r.name === open.name) ? "Put back the original" : "Delete"]] : [])]
      .map(([what, label]) => `<button type="button" data-dash="${what}">${label}</button>`).join("")}</div></details>`);
  for (const [what, list] of [["undo", dash.past], ["redo", dash.future]]) { const it = $("dash-bar").querySelector(`[data-dash="${what}"]`); if (it) it.disabled = !list.length; }
  $("dash-add").hidden = !dash.editing;
  if (dash.editing) put("dash-add", `<span class="eyebrow">Add</span>${button("charts", "Charts")}${button("number", "Number")}${button("text", "Text")}${button("image", "Image")}
    <select id="dash-add-filter" aria-label="Add a filter"><option value="">Filter…</option>${dashboardColumns(open.tiles).filter(c => !open.filters.some(f => f.column === c.name && f.role === c.role))
      .map(c => `<option value="${esc(`${c.role}|${c.name}`)}">${esc(c.name)} · ${counted(c.tiles, "tile")}</option>`).join("")}</select>
    ${button("view", "Save these filters as a view")}${dash.view ? button("unview", "Delete this view") : ""}`);
  $("dash-name").textContent = dash.name;
  $("dash-about").textContent = open?.about ?? ""; $("dash-about").hidden = !open?.about;
  $("dash-empty").hidden = !!open?.tiles.length;
  const slots = [["charts", "Charts"], ["number", "Number"], ["text", "Text"], ["image", "Image"]].map(([what, label]) => button(what, `+ ${label}`)).join("");
  $("dash-empty").innerHTML = open ? `<p>This dashboard is empty. Add its first tile.</p><div class="dash-slots">${slots}</div>`
    : `<p>A dashboard shows several charts, numbers and notes together, with filters over all of them.</p><button type="button" class="primary" data-dash="new">Make a dashboard</button>`;
  renderFilterBar(); renderTiles(); offerTyping(); renderFormat();
}

// ---- the box that asks
/** Shows a form in the box over the page. Gives its fields as { name: value } (several of one name as a list), or null. */
function askForm(title, body, { ok = "Save", start } = {}) {
  const dialog = $("dash-dialog");
  const reading = ok === "Close";   // a box that only shows something is wide and has one button
  dialog.classList.toggle("wide", reading);
  dialog.innerHTML = `<form method="dialog"><h2 id="dash-dialog-title">${esc(title)}</h2>${body}
    <div class="row"><button class="primary" value="ok"${reading ? " autofocus" : ""}>${esc(ok)}</button>${reading ? "" : '<button class="ghost" value="" formnovalidate>Cancel</button>'}</div></form>`;
  const form = dialog.querySelector("form");
  start?.(form);
  dialog.returnValue = "";
  dialog.showModal();
  if (reading) dialog.scrollTop = 0;   // the focus on the button below would otherwise open it part way down
  return new Promise(done => {
    dialog.addEventListener("close", () => {
      if (dialog.returnValue !== "ok") { done(null); return; }
      const data = new FormData(form);
      done({ form, all: name => data.getAll(name), get: name => String(data.get(name) ?? "").trim() });
    }, { once: true });
  });
}
const dashOptions = (list, chosen = "") => list.map(([value, label]) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`).join("");
/** The page's tables to choose one from, with a search box; `none` is a first line that chooses no table. */
const tablePicker = (label, chosen, none) => findList(label, `<select name="table" size="7" aria-label="${esc(label)}">${
  dashOptions([...(none ? [["", none]] : []), ...[...TABLES.keys()].filter(name => name !== QUERY_TABLE).map(name => [name, name])], chosen)}</select>`);
const nameField = (value, label = "Name") => `<label class="field">${label}<input type="text" name="name" value="${esc(value)}" maxlength="80" required autocomplete="off"></label>`;
/** A stored chart with every field filled in, as the Explorer would. */
const completeSpec = spec => withSpec({ filters: [], opts: {}, ...structuredClone(spec) }, surface, () => { ensureFields(); return specOf(); });
const suggestedSpecs = table => (TABLES.has(table) ? presetsFor(table) : []).map(({ label, chart, fields, opts }) => ({ label, spec: completeSpec({ table, chart, fields: { group: [], ...fields }, opts }) }));

async function newDashboard() {
  const names = allDashboards().map(e => e.name);
  const answer = await askForm("New dashboard", `${nameField(freeName("My dashboard", names))}
    ${tablePicker("Start with the suggested charts of", "", "Nothing: an empty page")}`, { ok: "Make it" });
  if (!answer) return;
  const table = answer.get("table"), tiles = table ? suggestedSpecs(table).slice(0, 6).map(({ spec }) => makeTile("chart", { spec })) : [];
  const made = emptyDashboard(freeName(answer.get("name"), names), tiles);
  if (!storeDashboard(null, made)) return;
  dash.editing = true;
  chooseDashboard(made.name);
}
async function addCharts() {
  const saved = localCharts().filter(e => CHARTS[e.spec.chart] && TABLES.has(e.spec.table) && e.spec.table !== QUERY_TABLE);
  const box = (value, label, more) => `<label class="check"><input type="checkbox" name="chart" value="${esc(value)}">${esc(label)} <span class="table-meta">${esc(more)}</span></label>`;
  const first = openDashboard().tiles.map(tileTable).find(name => TABLES.has(name)) ?? (state.table === QUERY_TABLE ? EXAMPLE_TABLE : state.table);
  const suggested = table => suggestedSpecs(table).map(({ label }, i) => box(`table ${i}`, label, "")).join("");
  const answer = await askForm("Add charts", `<p>Any chart can also be set up on the Explorer and sent here with “Add to dashboard”.</p>
    ${state.table === QUERY_TABLE ? "" : box("explorer", "The chart on the Explorer now", $("chart-title").textContent)}
    ${saved.length ? `<div class="eyebrow">Saved charts</div>${saved.map((e, i) => box(`saved ${i}`, e.name, e.spec.table)).join("")}` : ""}
    ${tablePicker("Suggested charts of", first)}<div class="group" data-suggested>${suggested(first)}</div>`, {
    ok: "Add", start: form => { form.elements.table.addEventListener("change", e => { form.querySelector("[data-suggested]").innerHTML = suggested(e.target.value); }); },
  });
  if (!answer) return;
  const offered = suggestedSpecs(answer.get("table"));
  const tiles = answer.all("chart").map(value => {
    const [from, i] = value.split(" ");
    return makeTile("chart", { spec: from === "explorer" ? specOf() : from === "saved" ? completeSpec(saved[i].spec) : offered[i].spec });
  });
  if (tiles.length) addTiles(tiles);
}

/** How a tile was made: its filters, its notes and the SQL that gives the same numbers. */
function showTileSource({ tile, out }) {
  const { used } = filtersOn(tile);
  askForm(out.title || "This tile", `<p>${used.length ? `Filtered by ${esc(used.map(describeFilter).join(" and "))}.` : "Not filtered."}</p><p>${esc(out.note || "")}</p>
    ${out.sql ? `<pre class="dash-sql">${esc(out.sql)}</pre>` : ""}`, { ok: "Close" });
}
function showTileNumbers(card) {
  const t = card.out?.table?.();
  if (!t) { dashNote("This tile has no numbers to list."); return; }
  const shown = t.rows.slice(0, 500), numeric = t.head.map((_, k) => shown.some(r => typeof r[k] === "number"));
  const cell = v => esc(typeof v === "number" ? fmt(v) : v ?? "");
  askForm(card.out.title, `${dataTable(t.head.map((h, k) => [esc(h), numeric[k]]), shown.map(r => r.map(cell)))}
    <div class="table-meta">${t.rows.length > shown.length ? `The first ${shown.length} of ${counted(t.rows.length, "row")}: “Save its numbers” has all of them.` : counted(t.rows.length, "row")}</div>`, { ok: "Close" });
}

/** Under a row of a table tile: the row itself, then each table the project lists for it, such as who played in a game. */
async function showRowDetails(card, row) {
  const { tile, out, surf } = card, details = rowDetails(tile), table = TABLES.get(tile.spec.table);
  if (!details.length || surf.grid.classList.contains("busy")) return;   // a second click while the first is read
  const shown = table.columns.filter(c => tile.spec.fields.cols_table.includes(c.name));
  surf.grid.classList.add("busy");
  try {
    const values = await loadColumns(table, [...new Set([...shown.map(c => c.name), ...details.flatMap(d => d.match)])]);
    const sections = await Promise.all(details.map(detail => detailTable(detail, values, row)));
    // a text column the rows are matched on, such as the club, is named even when the table does not show it
    const matched = table.columns.filter(c => c.role === "category" && !shown.includes(c) && details.some(d => d.match.includes(c.name)));
    const said = [...matched, ...tile.spec.fields.cols_table.map(name => shown.find(c => c.name === name)).filter(Boolean)]
      .map(c => `${esc(c.label ?? c.name)} <b>${esc(gridText(values[c.name][row], c, tile.formats?.[c.name]))}</b>`);
    askForm(out.title, `<p>${said.join(" · ")}</p>${sections.join("")}`, { ok: "Close" });
  } finally {
    surf.grid.classList.remove("busy");
  }
}
/** The rows of one listed table that match a row, under its heading. That table is sorted by its first match column. */
async function detailTable({ title, table: name, match: [key, ...others], columns }, values, row) {
  const table = TABLES.get(name), keys = (await loadColumns(table, [key]))[key];
  const first = keys.indexOf(values[key][row]), count = first < 0 ? 0 : keys.lastIndexOf(values[key][row]) + 1 - first;
  const part = count ? await readRows(table, [...new Set([...others, ...columns.map(([column]) => column)])], first, first + count) : {};
  const rows = [...Array(count).keys()].filter(i => others.every(column => part[column][i] === values[column][row]));
  const role = column => table.columns.find(c => c.name === column).role;
  const cells = i => columns.map(([column, , format]) => esc(gridText(part[column][i], table.columns.find(c => c.name === column), format)));
  return `<h3>${esc(title)}</h3>` + (rows.length ? dataTable(columns.map(([column, heading]) => [esc(heading), role(column) === "numeric"]), rows.map(cells), null, "details") : "<p>Nothing is recorded.</p>");
}

// ---- between a dashboard and the Explorer
function goToTab(name, address) {
  history.pushState(null, "", address || location.pathname + location.search);
  tabs.open(name);
}
/** Shows a tile's chart on the Explorer, as it is filtered now, or as it is stored when it is to be changed. */
function openTile(tile, change) {
  const spec = change ? structuredClone(tile.spec) : tileSpec(tile);
  if (!change) spec.filters.push(...filtersOn(tile).used);
  if (!TABLES.has(spec.table) || !CHARTS[spec.chart] || missingColumns(spec).length) { dashNote("This chart cannot be opened: its table, a column or its kind of chart is not on this page."); return; }
  goToTab("explorer", "");
  openChart(spec);
  dash.changing = change ? { name: dash.name, id: tile.id } : null;
  renderTileBar();
}
function renderTileBar() {
  $("tile-bar").hidden = !dash.changing;
  if (dash.changing) $("tile-bar-text").textContent = `You are changing a chart of “${dash.changing.name}”.`;
}
function backToDashboard(name) {
  dash.changing = null; renderTileBar();
  if (dash.name !== name) chooseDashboard(name);
  goToTab("dashboard", dashAddress());
}
const QUERY_NOT_KEPT = "A query’s result is gone after a reload, so a dashboard cannot keep it. Use “Join tables”, which keeps its table.";
$("tile-save").addEventListener("click", () => {
  const { name, id } = dash.changing, spec = specOf();
  if (spec.table === QUERY_TABLE) { toolsNote(QUERY_NOT_KEPT); return; }
  backToDashboard(name);
  if (!openDashboard()?.tiles.some(t => t.id === id)) { dashNote("The tile has been deleted since. Use “Add to dashboard” to keep the chart."); return; }
  const rowsOf = s => JSON.stringify([s.table, drillField(s), s.fields[drillField(s)]]);
  changeTile(id, t => ({ ...t, spec, drill: rowsOf(t.spec) === rowsOf(spec) ? t.drill?.filter(name => name !== spec.fields.r2 && name !== spec.fields.c1) : [] }));
});
$("tile-leave").addEventListener("click", () => backToDashboard(dash.changing.name));
$("add-to-dashboard").addEventListener("click", () => {
  if (state.table === QUERY_TABLE) { toolsNote(QUERY_NOT_KEPT); return; }
  if (!lastOut) { toolsNote("There is no chart to add."); return; }
  if (!openDashboard()) chooseDashboard("");
  if (!openDashboard()) { if (!storeDashboard(null, emptyDashboard("My dashboard"))) { toolsNote(DASH_FULL); return; } chooseDashboard("My dashboard"); }
  const before = openDashboard(), tiles = [...before.tiles, makeTile("chart", { spec: specOf() })];
  if (tiles.length > MAX_TILES) { toolsNote(`“${dash.name}” is full: a dashboard holds ${MAX_TILES} tiles.`); return; }
  if (!storeDashboard(before, { ...before, tiles })) { toolsNote(DASH_FULL); return; }
  dash.past.push(before); dash.future = [];
  toolsNote(`Added to “${dash.name}” on the Dashboard tab.`);
});

// ---- files
function saveDashboardFile() {
  const { name, about, style, tiles, filters, views } = openDashboard();
  saveFile(new Blob([JSON.stringify({ name, about, style, tiles, filters, views }, null, 1)], { type: "application/json" }), `${name.replace(/\W+/g, "_")}.json`);
}
async function loadDashboardFile(file) {
  try {
    const read = cleanDashboard(JSON.parse(await file.text())), made = { ...read, name: freeName(read.name, allDashboards().map(e => e.name)) };
    if (!storeDashboard(null, made)) return;
    chooseDashboard(made.name);
    dashNote(`Opened “${esc(made.name)}”.`);
  } catch (error) { dashNote(`Not opened: ${esc(error.message)}.`); }
}

// ---- what each button does
async function saveView() {
  const answer = await askForm("Save the filters as a view", nameField(dash.view)); if (!answer) return;
  const name = answer.get("name");
  dash.view = name;
  changeDashboard(d => { d.views = [...d.views.filter(v => v.name !== name), { name, filters: dash.filters.filter(filterIsSet) }]; });
  history.replaceState(null, "", dashAddress());
}
function deleteDashboard() {
  const gone = openDashboard();
  if (!writeDashboards(localDashboards().filter(e => e.name !== gone.name))) { dashNote(DASH_FULL); return; }
  if (readyOnes().some(r => r.name === gone.name)) { chooseDashboard(gone.name); dashNote("This is the original again."); return; }
  dash.removed = gone;
  chooseDashboard("");
  dashNote(`Deleted “${esc(gone.name)}”. <button type="button" class="link" data-dash="undelete">Undo</button>`);
}
/** The name a filter is shown under, and whether it takes one value from a menu. */
async function nameFilter(place) {
  const now = dash.filters[place];
  const answer = await askForm("The filter", `<label class="field">Shown as<input type="text" name="label" value="${esc(now.label ?? "")}" placeholder="${esc(now.column)}" maxlength="40" autocomplete="off"></label>
    <label class="check"><input type="checkbox" name="one"${now.one ? " checked" : ""}>Choose one value from a menu</label>`); if (!answer) return;
  const one = !!answer.get("one");   // the other kind of filter starts empty: its values may not fit
  setFilters(dash.filters.with(place, { ...(one === !!now.one ? now : { column: now.column, role: now.role }), label: answer.get("label") || undefined, one: one || undefined }));
}
/** A ready-made dashboard of the page's settings, or null when a table of it is not on the page. A chart tile there is written
    { kind, w, h, about, ignores, table, chart, fields, filters, opts, look }; the rest is as in a stored dashboard. */
function readyDashboard(raw) {
  if (raw.tiles.some(t => t.table && !TABLES.has(t.table))) return null;
  const tiles = raw.tiles.map(tile => {
    if (tile.kind !== "chart") return tile;
    const { table, chart, fields, filters = [], opts = {}, look = {} } = tile, spec = completeSpec({ table, chart, filters, opts, fields: { group: [], ...fields } });
    return { ...tile, spec: { ...spec, opts: withLook(spec, look) } };
  });
  return { ...cleanDashboard({ ...raw, tiles }), ready: true };
}
const DASH_ACTIONS = {
  new: newDashboard, charts: addCharts, number: addNumber, text: () => addTiles([makeTile("text", { text: "# A heading\nWords under it" })]), image: () => addTiles([makeTile("image", { src: "", alt: "", title: "", fit: "contain" })]), view: saveView,
  page: () => selectTile(""), rename: () => { dash.editing = true; dash.selected = ""; showDashboard(); showTab($("dash-format-boxes"), "Basics"); $("dash-format").querySelector('[data-set="dash.name"]').focus(); }, delete: deleteDashboard, save: saveDashboardFile,
  edit: () => { Object.assign(dash, { editing: !dash.editing, selected: "", stale: true }); dash.picked.clear(); dash.drilled.clear(); showDashboard(); },
  undo: () => stepBack(dash.past, dash.future), redo: () => stepBack(dash.future, dash.past),
  print: () => window.print(),
  full: () => (document.fullscreenElement ? document.exitFullscreen() : $("dashboard-panel").requestFullscreen()),
  load: () => $("dash-file").click(),
  link: async () => {
    const copied = await copyText(new URL(dashAddress(), location.href).href);
    dashNote(!copied ? "The browser did not allow copying." : shared.none ? "Copied. This page keeps dashboards in each browser, so the link works only in this one: send “Save as a file” to someone else." : "Copied the link.");
  },
  copy: () => {
    const made = { ...structuredClone(openDashboard()), name: freeName(dash.name, allDashboards().map(e => e.name)) };
    if (storeDashboard(null, made)) chooseDashboard(made.name);
  },
  unview: () => { const name = dash.view; dash.view = ""; changeDashboard(d => { d.views = d.views.filter(v => v.name !== name); }); history.replaceState(null, "", dashAddress()); },
  undelete: () => {
    const back = dash.removed; if (!back) return;
    dash.removed = null;
    const made = { ...back, name: freeName(back.name, allDashboards().map(e => e.name)) };
    if (storeDashboard(null, made)) chooseDashboard(made.name);
  },
};
/** The filter values chosen now. While editing they become the dashboard's own, which everyone starts with. */
function setFilters(filters) {
  dash.filters = filters; dash.view = "";
  history.replaceState(null, "", dashAddress());
  if (dash.editing) changeDashboard(d => { d.filters = filters; }); else showDashboard();
}
const TILE_MENU = [["format", "Format", "chart number text image"], ["earlier", "Move earlier", "chart number text image"], ["later", "Move later", "chart number text image"], ["copy", "Duplicate", "chart number text image"], ["delete", "Delete", "chart number text image"]];
const LOOK_MENU = [["explore", "Open on the Explorer", "chart"], ["source", "How it was made", "chart number"], ["numbers", "Show its numbers", "chart number"], ["csv", "Save its numbers (CSV)", "chart number"], ["png", "Save as a picture (PNG)", "chart"], ["full", "Full screen", "chart number text image"]];
const placeOf = id => openDashboard().tiles.findIndex(t => t.id === id);
const moveTile = (id, by) => changeDashboard(d => { d.tiles = movedTile(d.tiles, id, placeOf(id) + by); });
const resizeTile = (id, [w, h]) => changeTile(id, t => resizedTile(t, t.w + w, t.h + h));
const TILE_ACTIONS = {
  format: ({ tile }) => selectTile(tile.id), styleAll: ({ tile }) => styleAllLike(tile), unstyle: ({ tile }) => clearStyle(tile), change: ({ tile }) => openTile(tile, true), explore: ({ tile }) => openTile(tile, false),
  copy: ({ tile }) => changeDashboard(d => { if (d.tiles.length < MAX_TILES) d.tiles.splice(placeOf(tile.id) + 1, 0, { ...structuredClone(tile), id: newTileId() }); }),
  delete: ({ tile }) => { changeDashboard(d => { d.tiles = d.tiles.filter(t => t.id !== tile.id); }); dashNote("Deleted the tile. Undo brings it back."); },
  earlier: ({ tile }) => moveTile(tile.id, -1), later: ({ tile }) => moveTile(tile.id, 1),
  numbers: showTileNumbers, source: showTileSource, full: ({ node }) => node.requestFullscreen(),
  csv: ({ out }) => { if (out?.table) saveFile(new Blob([csvText(out.table())], { type: "text/csv" }), `${out.title.replace(/\W+/g, "_")}.csv`); else dashNote("This tile has no numbers to save."); },
  png: ({ surf, out }) => downloadPng({ surf, out, title: out.title, stem: out.title.replace(/\W+/g, "_"), say: text => dashNote(esc(text)) }),
  up: ({ tile }) => { dash.drilled.set(tile.id, dash.drilled.get(tile.id).slice(0, -1)); renderTiles(); },
  unpick: ({ tile }) => { dash.picked.delete(tile.id); renderFilterBar(); renderTiles(); },
};
const runAction = async work => { try { await work(); } catch (error) { console.error(error); dashNote(`That did not work: ${esc(error.message)}`); } };

/** Connects the tab, the first time it opens. */
function buildDashboardTab(panel) {
  const grid = $("dash-grid"), cardOf = target => dash.cards.get(target.closest(".dash-tile")?.dataset.id ?? dash.selected);
  panel.addEventListener("click", e => {
    const { target } = e, action = target.closest("[data-dash]")?.dataset.dash, tileAction = target.closest("[data-do]")?.dataset.do;
    for (const menu of panel.querySelectorAll(".dash-menu[open], .dash-values[open]")) if (!menu.contains(target) || action || tileAction) menu.open = false;
    if (action) runAction(DASH_ACTIONS[action]);
    else if (tileAction) runAction(() => TILE_ACTIONS[tileAction](cardOf(target)));
    else if (dash.editing && grid.contains(target) && !target.closest("button, summary, a, .dash-resize")) selectTile(target.closest(".dash-tile")?.dataset.id ?? "");
    else if (target.id === "dash-clear") { dash.picked.clear(); setFilters(withValues(dash.filters, firstFilters())); }
    else if (target.dataset.filterLook) runAction(() => nameFilter(Number(target.dataset.filterLook)));
    else if (target.dataset.unfilter) setFilters(dash.filters.toSpliced(Number(target.dataset.unfilter), 1));
    else if (target.dataset.apply) {
      const place = Number(target.dataset.apply), values = [...target.parentElement.querySelectorAll(".dash-list input:checked")].map(i => i.value);
      setFilters(dash.filters.map((f, i) => (i === place ? { ...f, values } : f)));
    }
  });
  panel.addEventListener("change", ({ target }) => {
    if (target.id === "dash-choose") chooseDashboard(target.value);
    else if (target.id === "dash-view") chooseDashboard(dash.name, target.value);
    else if (target.id === "dash-add-filter" && target.value) { const [role, ...name] = target.value.split("|"); setFilters([...dash.filters, { column: name.join("|"), role }]); }
    else if (target.id === "dash-file" && target.files[0]) { loadDashboardFile(target.files[0]); target.value = ""; }
    else if (target.dataset.one) setFilters(dash.filters.map((f, i) => (i === Number(target.dataset.one) ? oneValue(f, target.value) : f)));
    else if (target.dataset.range) setFilters(dash.filters.map((f, i) => (i === Number(target.dataset.range) ? { ...f, [target.dataset.end]: target.value } : f)));
  });
  panel.addEventListener("input", ({ target }) => {
    if (target.matches("[data-find]")) narrowList(target);
    else if (target.type === "search" && target.closest(".dash-values")) runAction(() => fillValues(target.closest(".dash-values"), target.value));
  });
  panel.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-find]")) e.preventDefault(); });   // not the dialog's OK
  panel.addEventListener("toggle", ({ target }) => {   // the lists and menus are filled when they open
    if (!target.open) return;
    if (target.matches(".dash-values")) runAction(() => fillValues(target));
    const card = target.matches(".dash-tile .dash-menu") && cardOf(target);
    if (card) target.querySelector("div").innerHTML = [...(dash.editing ? TILE_MENU : []), ...LOOK_MENU].filter(([, , kinds]) => kinds.includes(card.tile.kind))
      .map(([what, label]) => `<button type="button" data-do="${what}">${label}</button>`).join("");
  }, true);

  // moving: drag the grip onto another tile, or the arrow keys on it
  let dragged = null;
  const dropPlace = e => { const over = e.target.closest(".dash-tile"); if (!over || !dragged || over === dragged) return null; const box = over.getBoundingClientRect(); return { over, after: e.clientX > box.left + box.width / 2 }; };
  const unmark = () => grid.querySelectorAll(".drop-before, .drop-after").forEach(n => n.classList.remove("drop-before", "drop-after"));
  grid.addEventListener("pointerdown", e => { const tile = e.target.closest(".dash-grip")?.closest(".dash-tile"); if (tile) tile.draggable = true; });
  grid.addEventListener("pointerup", e => { const tile = e.target.closest(".dash-tile"); if (tile) tile.draggable = false; });
  grid.addEventListener("dragstart", e => { dragged = e.target.closest(".dash-tile"); dragged.classList.add("dragged"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragged.dataset.id); });
  grid.addEventListener("dragover", e => { const at = dropPlace(e); if (!at) return; e.preventDefault(); unmark(); at.over.classList.add(at.after ? "drop-after" : "drop-before"); });
  grid.addEventListener("drop", e => {
    const at = dropPlace(e); if (!at) return;
    e.preventDefault();
    const { id } = dragged.dataset, others = openDashboard().tiles.filter(t => t.id !== id);
    changeDashboard(d => { d.tiles = movedTile(d.tiles, id, others.findIndex(t => t.id === at.over.dataset.id) + (at.after ? 1 : 0)); });
  });
  grid.addEventListener("dragend", () => { unmark(); if (dragged) { dragged.classList.remove("dragged"); dragged.draggable = false; } dragged = null; });
  grid.addEventListener("keydown", e => {
    if (!e.target.matches(".dash-grip") || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const { id } = cardOf(e.target).tile, along = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key], sideways = ["ArrowLeft", "ArrowRight"].includes(e.key);
    if (e.shiftKey) resizeTile(id, sideways ? [along, 0] : [0, along]); else moveTile(id, along);
    dash.cards.get(id).node.querySelector(".dash-grip").focus();   // the tile was put in another place: the keyboard stays on it
  });
  // resizing: the size follows the pointer and is stored when it is let go
  grid.addEventListener("pointerdown", e => {
    if (!e.target.matches(".dash-resize")) return;
    const card = cardOf(e.target), { tile } = card, handle = e.target, gap = dash.style.gap ?? 12, column = (grid.clientWidth + gap) / TILE_COLUMNS, row = rowSteps(dash.style, pageSettings.scale()) * FINE_ROW;
    let size = tile;
    const follow = move => { size = resizedTile(tile, tile.w + (move.clientX - e.clientX) / column, tile.h + (move.clientY - e.clientY) / row); card.tile = size; placeTiles(); };
    const stop = () => { handle.removeEventListener("pointermove", follow); card.tile = tile; if (size.w !== tile.w || size.h !== tile.h) changeTile(tile.id, t => ({ ...t, w: size.w, h: size.h })); };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", follow);
    handle.addEventListener("lostpointercapture", stop, { once: true });
  });

  listenToFormat($("dash-format"));
  listenInPlace(panel);
  new ResizeObserver(placeTiles).observe(grid);
  addEventListener("beforeprint", () => { grid.classList.add("dash-paper"); placeTiles(); grid.classList.remove("dash-paper"); });   // paper is narrower: more lines
  addEventListener("afterprint", placeTiles);
  document.fonts.addEventListener("loadingdone", redrawDashboard);

  const asked = () => new URLSearchParams(location.hash.slice(1));
  addEventListener("hashchange", () => { if (tabs.isOpen("dashboard") && asked().has("dashboard")) chooseDashboard(asked().get("dashboard"), asked().get("view") ?? ""); });
  addEventListener("storage", e => { if (e.key === DASHBOARDS_KEY) reloadDashboard(); });
  let resized = 0, width = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === width) return;   // a phone hiding its address bar changes only the height
    width = innerWidth; clearTimeout(resized); resized = setTimeout(redrawDashboard, 300);   // charts drawn as SVG do not resize themselves
  });
  if (asked().has("dashboard") || !dash.name) chooseDashboard(asked().get("dashboard") ?? "", asked().get("view") ?? "");
  return { show: showDashboard };
}
const startDashboard = () => tabs.register("dashboard", buildDashboardTab, { owns: params => params.has("dashboard"), address: dashAddress });
