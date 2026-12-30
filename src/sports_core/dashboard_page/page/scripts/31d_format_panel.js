/* The Format panel beside a dashboard that is being edited: the words, numbers, colors, sizes and spacing of the tile that was
   clicked, or of the whole dashboard. Every change shows at once and can be undone. */
// ---------------------------------------------------------------- which boxes there are
const numericColumns = table => (TABLES.get(table)?.columns ?? []).filter(c => c.role === "numeric").map(c => c.name);
const asOptions = (names, none) => [...(none === undefined ? [] : [["", none]]), ...names.map(name => [name, name])];
const ROLES_BY = new Set(["numeric", "date"]);
/** The boxes for what a number tile measures. */
function numberBoxes(tile) {
  const table = TABLES.get(tile.table), box = (key, label, kind, more) => ({ set: `tile.${key}`, label, kind, value: tile[key] ?? "", ...more });
  return [box("table", "Table", "select", { options: asOptions([...new Set([tile.table, ...TABLES.keys()])].filter(name => name !== QUERY_TABLE)) }),
    box("agg", "Measure", "select", { options: ALL_AGGS }),
    ...(tile.agg === "count" ? [] : [box("column", "Of column", "select", { options: asOptions(numericColumns(tile.table), "Choose a column") })]),
    box("by", "Latest value of (compared with the one before)", "select", { options: asOptions((table?.columns ?? []).filter(c => ROLES_BY.has(c.role)).map(c => c.name), "All rows together"), hint: "Dates count by month." }),
    box("format", "Written as", "select", { options: Object.entries(NUMBER_FORMATS).map(([key, [label]]) => [key, label]) }),
    box("prefix", "Before the number", "text", { hint: "Nothing" }), box("suffix", "After the number", "text", { hint: "Nothing" }),
    box("target", "Target", "number", { hint: "None" }), box("better", "Better is", "select", { options: [["higher", "Higher"], ["lower", "Lower"]] })];
}
/** Which clicks and filters reach a tile, and what a click on it does. */
function clickBoxes(tile) {
  const table = tile.spec && TABLES.get(tile.spec.table), levels = table && PICKABLE.has(tile.spec.chart) ? table.columns.filter(c => c.role !== "date" && c.name !== tile.spec.fields.x).map(c => c.name) : [];
  return [...(levels.length ? [["0", "A click opens a bar into", "Nothing: it filters the other tiles"], ["1", "and then into", "Nothing more"]].map(([n, label, none]) => ({ set: `drill.${n}`, label, kind: "select", value: tile.drill?.[n] ?? "", options: asOptions(levels, none) })) : []),
    ...dash.filters.map(f => ({ set: `ignore.${f.column}`, label: `Leave out the filter ${filterName(f)}`, kind: "check", value: !!tile.ignores?.includes(f.column) })),
    { set: "tile.fixed", label: "Leave out every filter, and clicks on other tiles", kind: "check", value: !!tile.fixed }];
}
const placeBoxes = tile => [["w", "Width (of 12 columns)", 2, TILE_COLUMNS], ["h", "Height (rows)", ...tileRows(tile.kind)], ["x", "Starts in column", 1, TILE_COLUMNS]].map(([key, label, min, max]) => ({ set: `place.${key}`, label, kind: "number", min, max, value: tile[key] ?? "" }));
function tileParts(card) {
  const { tile, out } = card, words = (key, label, more) => ({ set: `tile.${key}`, label, kind: "text", value: tile[key] ?? "", ...more }), subtitle = words("about", "Subtitle", { hint: "None" });
  const auto = out?.auto ?? { title: "", axes: {} }, under = chartUnder(tile), look = tile.kind === "chart" ? lookOf(tile.spec) : {}, boxes = lookBoxes(look, auto);
  const own = {
    chart: () => [{ title: "Title and subtitle ", open: true, boxes: [...boxes.words, subtitle], more: `<button type="button" class="ghost" data-do="change">Change the data on the Explorer</button>` },
      { title: "Axes, target and labels", boxes: boxes.axes }, { title: "Colors and lines", open: true, boxes: chartStyleBoxes(look, auto, under) }],
    number: () => [{ title: "Title and subtitle ", open: true, boxes: [words("title", "Title", { hint: numberTitle(tile) }), subtitle] }, { title: "What it shows", open: true, boxes: numberBoxes(tile) }],
    text: () => [{ title: "Words ", open: true, boxes: [words("text", "Text", { kind: "area", hint: "# heading, ## smaller heading, - list, --- line, **bold**, *slanted*, [words](https://address). Empty: a space." })] }],
    image: () => [{ title: "Picture", open: true, boxes: [{ set: "image.file", label: "From this computer", kind: "file", hint: "Made smaller and kept with the dashboard." }, words("src", "Or its web address", { value: tile.src.startsWith("data:") ? "" : tile.src, hint: tile.src ? "A picture from this computer" : "https://…" }),
      words("alt", "What it shows, for screen readers"), words("fit", "Fit", { kind: "select", options: [["contain", "Show all of it"], ["cover", "Fill the tile"]] }), words("title", "Title", { hint: "None" }), subtitle] }],
  }[tile.kind]();
  const page = { ...inkOn(groundOf(tile, dash.style)), ...underStyle(dash.style, tile.kind) };
  return [...own, ...styledParts(tile).map(([part, controls], i) => ({ title: `${part} style`, open: !i && tile.kind !== "chart", boxes: styleBoxes("style", controls, cleanStyle(tile.style, TILE_CONTROLS), page) })),
    ...(tileTable(tile) ? [{ title: "Filters and clicks", boxes: clickBoxes(tile) }] : []), { title: "Size and place", boxes: placeBoxes(tile) }];
}
function pageParts(open) {
  const part = (title, controls, more) => ({ title, boxes: styleBoxes("page", controls, dash.style), ...more });
  return [{ title: "Name and purpose", open: true, boxes: [{ set: "dash.name", label: "Name", value: open.name }, { set: "dash.about", label: "What it is for", kind: "area", value: open.about ?? "" }] },
    ...Object.entries(PAGE_STYLE).map(([title, controls], i) => part(title, controls, { open: i < 2 })), part("All charts", CHART_STYLE),
    ...Object.entries(TILE_STYLE).map(([title, controls]) => part(`All tiles: ${title.toLowerCase()}`, controls))];
}
const TILE_NAMES = { chart: "Chart", number: "Number", text: "Text", image: "Image" };
/** Shows the panel for what is selected; it is there only while editing. */
function renderFormat() {
  const panel = $("dash-format"), open = openDashboard(), card = dash.cards.get(dash.selected);
  panel.hidden = !dash.editing || !open;
  $("dash-main").classList.toggle("formatting", !panel.hidden);
  if (panel.hidden) return;
  if (!card) dash.selected = "";
  $("dash-format-title").textContent = card ? TILE_NAMES[card.tile.kind] : "Whole dashboard";
  $("dash-format-tools").innerHTML = card ? `<button type="button" class="link" data-dash="page">Whole dashboard</button><button type="button" class="link" data-do="styleAll">Use this style for all tiles</button><button type="button" class="link" data-do="unstyle">Clear its style</button>`
    : `<span class="table-meta">Click a tile to change only that one.</span>`;
  renderBoxes($("dash-format-boxes"), card ? tileParts(card) : pageParts(open));
}
function selectTile(id) {
  dash.selected = id;
  for (const [tileId, { node }] of dash.cards) node.classList.toggle("selected", tileId === id);
  renderFormat();
  $("dash-format").scrollTop = 0;
  dash.cards.get(id)?.node.scrollIntoView({ block: "nearest" });
}

// ---------------------------------------------------------------- what a box changes
function renameDashboard(typed) {
  const name = typed.trim();
  if (!name || name === dash.name) { renderFormat(); return; }
  if (allDashboards().some(e => e.name === name)) { dashNote(`There is already a dashboard “${esc(name)}”.`); return; }
  changeDashboard(d => { d.name = name.slice(0, 80); });
  history.replaceState(null, "", dashAddress());
}
/** A number tile after `key` changed: a column the new table lacks gives way to one it has. */
function changedNumber(tile, key, value) {
  const next = { ...tile, [key]: value }, columns = numericColumns(next.table);
  if (next.agg !== "count" && !columns.includes(next.column)) next.column = columns[0] ?? "";
  if (!TABLES.get(next.table)?.columns.some(c => c.name === next.by && ROLES_BY.has(c.role))) next.by = "";
  return next;
}
const changeSelected = edit => changeTile(dash.selected, edit);
const BOX_CHANGES = {
  dash: (key, value) => (key === "name" ? renameDashboard(value) : changeDashboard(d => { d.about = value; })),
  page: (key, value) => changeDashboard(d => { d.style = withStyle(d.style, DASHBOARD_CONTROLS, key, value); }),
  tile: (key, value) => changeSelected(t => (t.kind === "number" ? changedNumber(t, key, value) : { ...t, [key]: key === "src" ? value.trim() : value })),
  style: (key, value) => changeSelected(t => ({ ...t, style: withStyle(t.style, TILE_CONTROLS, key, value, underStyle(dash.style, t.kind)) })),
  look: (key, value) => changeSelected(t => ({ ...t, spec: { ...t.spec, opts: withLook(t.spec, { [key]: value }, cleanStyle(dash.style, CHART_STYLE)) } })),
  place: (key, value) => changeSelected(t => (key === "x" ? { ...t, x: value === "" ? undefined : between(value, 1, TILE_COLUMNS) } : value === "" ? t : resizedTile(t, key === "w" ? value : t.w, key === "h" ? value : t.h))),
  ignore: (column, on) => changeSelected(t => ({ ...t, ignores: [...(t.ignores ?? []).filter(c => c !== column), ...(on ? [column] : [])] })),
  drill: (n, value) => changeSelected(t => { const levels = [t.drill?.[0] ?? "", t.drill?.[1] ?? ""].with(Number(n), value); return { ...t, drill: [...new Set(levels.filter(Boolean))] }; }),
};
function changeBox(set, value) {
  const dot = set.indexOf(".");
  BOX_CHANGES[set.slice(0, dot)](set.slice(dot + 1), value);
}
const IMAGE_SIDE = 900, IMAGE_CHARACTERS = 400_000;
/** A picture from this computer, made small enough to be kept with the dashboard. */
async function takePicture(file) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("this file is not a picture the browser can read"); });
  const canvas = document.createElement("canvas"), shrink = Math.min(1, IMAGE_SIDE / Math.max(picture.width, picture.height));
  canvas.width = Math.max(1, Math.round(picture.width * shrink)); canvas.height = Math.max(1, Math.round(picture.height * shrink));
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  const src = canvas.toDataURL("image/webp", 0.85);
  if (src.length > IMAGE_CHARACTERS) throw new Error("this picture is too detailed to keep: give its web address, or a smaller one");
  changeSelected(t => ({ ...t, src, alt: t.alt || file.name.replace(/\.\w+$/, "") }));
}
/** Gives every tile the style of this one; the tile then follows the dashboard like the others. */
function styleAllLike(tile) {
  const look = tile.kind === "chart" ? cleanStyle(tile.spec.opts.look, CHART_STYLE) : {};
  changeDashboard(d => { d.style = { ...d.style, ...cleanStyle(tile.style, TILE_CONTROLS), ...look }; });
}
function clearStyle(tile) {
  const none = Object.fromEntries(CHART_STYLE.map(c => [c.key, ""]));
  changeTile(tile.id, ({ style, ...t }) => (t.kind === "chart" ? { ...t, spec: { ...t.spec, opts: withLook(t.spec, none) } } : t));
}
function addNumber() {
  const table = dashboardColumns(openDashboard().tiles)[0]?.table ?? (TABLES.has(state.table) && state.table !== QUERY_TABLE ? state.table : EXAMPLE_TABLE);
  addTiles([makeTile("number", { title: "", table, agg: "count", column: "", by: "", target: "", better: "higher", format: "auto" })]);
}
/** A color shows on the page while it is being picked, before it is kept. */
function previewColor(set, value) {
  const [where, key] = set.split("."), card = dash.cards.get(dash.selected);
  if (where === "style" && card) putTileStyle(card, { ...tileStyle(card.tile, dash.style), [key]: value });
  if (where !== "page") return;
  if (PAGE_CONTROLS.some(c => c.key === key)) putPageStyle({ ...dash.style, [key]: value });
  else for (const each of dash.cards.values()) putTileStyle(each, tileStyle(each.tile, { ...dash.style, [key]: value }));
}
function listenToFormat(panel) {
  panel.addEventListener("change", ({ target }) => {
    const { set } = target.dataset; if (!set) return;
    runAction(() => (set === "image.file" ? target.files[0] && takePicture(target.files[0]) : changeBox(set, boxValue(target))));
  });
  panel.addEventListener("input", ({ target }) => { if (target.type === "color") previewColor(target.dataset.set, target.value); });
  panel.addEventListener("click", ({ target }) => { if (target.dataset.auto) runAction(() => changeBox(target.dataset.auto, "")); });
}
