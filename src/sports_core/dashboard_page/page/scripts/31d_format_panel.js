/* The Format panel beside a dashboard that is being edited: the words, numbers, colors, sizes and spacing of the tile that was
   clicked, or of the whole dashboard. Every change shows at once and can be undone. */
// ---------------------------------------------------------------- which boxes there are
const numericColumns = table => (TABLES.get(table)?.columns ?? []).filter(c => c.role === "numeric").map(c => c.name);
const asOptions = (names, none) => [...(none === undefined ? [] : [["", none]]), ...names.map(name => [name, name])];
const ROLES_BY = new Set(["numeric", "date"]);
const TILE_HELP = {
  table: "The data table the number is calculated from.", agg: "How the rows are combined, such as a count, sum or average.", column: "The numeric column that is measured.",
  by: "Shows the value for the latest period of this column, with the change from the period before.", format: "How the number is written.",
  prefix: "Text placed before the number, such as a currency sign.", suffix: "Text placed after the number, such as a unit.",
  target: "The value to reach. The tile shows whether it is met.", better: "Whether a higher or a lower value is the good result.",
  title: "The heading at the top of the tile.", about: "A short line under the title.", text: "The words on the tile. Start a line with # for a heading or - for a list.",
  src: "The web address of a picture, starting with https://.", alt: "A description of the picture, read aloud by screen readers.", fit: "Shows the whole picture, or fills the tile and crops the edges.",
};
/** The boxes for what a number tile measures; `latest` is the value on show, which names the standard format. */
function numberBoxes(tile, latest) {
  const table = TABLES.get(tile.table), box = (key, label, kind, more) => ({ set: `tile.${key}`, label, kind, value: tile[key] ?? "", help: TILE_HELP[key], ...more });
  return [box("table", "Table", "select", { find: true, options: asOptions([...new Set([tile.table, ...TABLES.keys()])].filter(name => name !== QUERY_TABLE)) }),
    box("agg", "Measure", "select", { options: ALL_AGGS }),
    ...(tile.agg === "count" ? [] : [box("column", "Of column", "select", { options: asOptions(numericColumns(tile.table), "Choose a column") })]),
    box("by", "Latest value of (compared with the one before)", "select", { options: asOptions((table?.columns ?? []).filter(c => ROLES_BY.has(c.role)).map(c => c.name), "All rows together"), hint: "Dates count by month." }),
    box("format", "Written as", "select", { auto: finite(latest) ? fmt(latest) : "", options: Object.entries(NUMBER_FORMATS).map(([key, [label]]) => [key, label]) }),
    box("prefix", "Before the number", "text", { hint: "Nothing" }), box("suffix", "After the number", "text", { hint: "Nothing" }),
    box("target", "Target", "number", { hint: "None" }), box("better", "Better is", "select", { options: [["higher", "Higher"], ["lower", "Lower"]] })];
}
/** Which clicks and filters reach a tile, and what a click on it does. */
function clickBoxes(tile) {
  const table = tile.spec && TABLES.get(tile.spec.table), pivot = tile.spec?.chart === "pivot", { x, r1, r2, c1 } = tile.spec?.fields ?? {}, used = pivot ? [r1, r2, c1] : [x];
  const levels = table && drillField(tile.spec) ? table.columns.filter(c => c.role !== "date" && !used.includes(c.name)).map(c => c.name) : [];
  return [...(levels.length ? [["0", `A click opens a ${pivot ? "row" : "bar"} into`, pivot ? "Nothing" : "Nothing: it filters the other tiles"], ["1", "and then into", "Nothing more"]].map(([n, label, none]) => ({ set: `drill.${n}`, label, kind: "select", help: n === "0" ? `After Done editing, clicking a ${pivot ? "row" : "bar"} opens it, broken down by this column.` : "The column for a second level of detail.", value: tile.drill?.[n] ?? "", options: asOptions(levels, none) })) : []),
    ...dash.filters.map(f => ({ set: `ignore.${f.column}`, label: `Leave out the filter ${filterName(f)}`, kind: "check", help: "This tile keeps all its rows when this dashboard filter is used.", value: !!tile.ignores?.includes(f.column) })),
    { set: "tile.fixed", label: "Leave out every filter, and clicks on other tiles", kind: "check", help: "This tile ignores the filter bar and clicks on other tiles.", value: !!tile.fixed }];
}
/** How a table tile writes its numbers: each numeric column of a row list, or the one measure of a pivot. */
const FORMAT_COLUMNS = 20;   // a very wide row list shows boxes for its first numeric columns only
function tableBoxes(tile, latest) {
  const { chart, table, fields } = tile.spec, options = [["", chart === "pivot" ? "Standard" : "As stored"], ...Object.entries(NUMBER_FORMATS).slice(1).map(([key, [label]]) => [key, label])];
  const box = (column, label, help) => ({ set: `format.${column}`, label, kind: "select", help, options, value: tile.formats?.[column] ?? "" });
  if (chart === "pivot") return [{ ...box("", "Numbers", "How the numbers in the cells are written."), auto: finite(latest) ? fmt(latest) : "" }, { set: "field.shade", label: "Shade the cells by value", kind: "check", help: "Colors each cell by how large its value is.", value: !!fields.shade }];
  if (chart !== "table") return [];
  const numeric = new Set(numericColumns(table));
  return (fields.cols_table ?? []).filter(name => numeric.has(name)).slice(0, FORMAT_COLUMNS).map(name => box(name, `Numbers in ${name}`, `How the numbers in the ${name} column are written.`));
}
const placeBoxes = tile => [["w", "Width (of 12 columns)", 2, TILE_COLUMNS, "Tile width in grid columns, 2 to 12."], ["h", "Height (rows)", ...tileRows(tile.kind), "Tile height in grid rows."],
  ["x", "Starts in column", 1, TILE_COLUMNS, "The grid column of the tile’s left edge, 1 to 12. Leave empty to place it after the tile before."]]
  .map(([key, label, min, max, help]) => ({ set: `place.${key}`, label, kind: "number", min, max, help, value: tile[key] ?? "" }));
function tileParts(card) {
  const { tile, out } = card, words = (key, label, more) => ({ set: `tile.${key}`, label, kind: "text", value: tile[key] ?? "", help: TILE_HELP[key], ...more }), subtitle = words("about", "Subtitle", { hint: "None" });
  const auto = out?.auto ?? { title: "", axes: {} }, under = chartUnder(tile), look = tile.kind === "chart" ? lookOf(tile.spec) : {}, boxes = lookBoxes(look, auto);
  const own = {
    chart: () => [{ title: "Title and subtitle ", boxes: [...boxes.words, subtitle], more: `<button type="button" class="ghost" data-do="change" data-tip="Opens this chart on the Explorer to change its table, columns or chart type.">Change the data on the Explorer</button>` },
      ...(TABLE_CHARTS.has(tile.spec.chart) ? [{ title: "Numbers", tab: "Table", boxes: tableBoxes(tile, out?.table?.().rows.at(-1)?.[3]) }]
        : [{ title: "Axes, target and labels", tab: "Chart", boxes: boxes.axes }, { title: "Colors and lines", tab: "Chart", boxes: chartStyleBoxes(look, auto, under) }])],
    number: () => [{ title: "Title and subtitle ", boxes: [words("title", "Title", { hint: numberTitle(tile) }), subtitle] }, { title: "What it shows", tab: "Data", boxes: numberBoxes(tile, out?.table?.().rows.at(-1)?.[tile.by ? 1 : 0]) }],
    text: () => [{ title: "Words ", boxes: [words("text", "Text", { kind: "area", hint: "# heading, ## smaller heading, - list, --- line, **bold**, *slanted*, [words](https://address). Empty: a space." })] }],
    image: () => [{ title: "Picture", boxes: [{ set: "image.file", label: "From this computer", kind: "file", help: "Uploads a picture. It is resized and saved with the dashboard.", hint: "Made smaller and kept with the dashboard." }, words("src", "Or its web address", { value: tile.src.startsWith("data:") ? "" : tile.src, hint: tile.src ? "A picture from this computer" : "https://…" }),
      words("alt", "What it shows, for screen readers"), words("fit", "Fit", { kind: "select", options: [["contain", "Show all of it"], ["cover", "Fill the tile"]] }), words("title", "Title", { hint: "None" }), subtitle] }],
  }[tile.kind]();
  const handed = underStyle(dash.style, tile.kind), ground = groundOf(tile, dash.style);
  const page = { ...inkOn(ground), ...tableColors(ground), ...tableInk({ ...handed, ...tile.style }), ...handed };
  return [...own, ...styledParts(tile).map(([part, controls]) => ({ title: `${part} style`, tab: part === "Table" ? "Table" : "Style", boxes: styleBoxes("style", controls, cleanStyle(tile.style, TILE_CONTROLS), page) })),
    ...(tileTable(tile) ? [{ title: "Filters and clicks", tab: "Filters", boxes: clickBoxes(tile) }] : []), { title: "Size and place", boxes: placeBoxes(tile) }];
}
function pageParts(open) {
  const part = (title, tab, controls, under) => ({ title, tab, boxes: styleBoxes("page", controls, dash.style, under) });
  return [{ title: "Name and purpose", boxes: [{ set: "dash.name", label: "Name", help: "The dashboard’s name, shown at the top and in the list of dashboards.", value: open.name },
    { set: "dash.about", label: "What it is for", help: "A line under the name that says what the dashboard answers.", kind: "area", value: open.about ?? "" }] },
    ...Object.entries(PAGE_STYLE).map(([title, controls]) => part(title, "Look", controls, pageInk(dash.style))), part("All charts", "Charts", CHART_STYLE, cleanStyle(inkOn(sharedGround(dash.style)), CHART_STYLE)),
    ...Object.entries(TILE_STYLE).map(([title, controls]) => part(`All tiles: ${title.toLowerCase()}`, "Tiles", controls, cardInk(dash.style)))];
}
/** The boxes changed most often, by what is selected: they are on the panel's first tab. */
const MAIN_BOXES = {
  chart: ["look.title", "tile.about", "look.color1", "drill.0", "drill.1", "place.w", "place.h", "place.x"],
  number: ["tile.title", "tile.about", "tile.table", "tile.agg", "tile.column", "tile.format", "place.w", "place.h", "place.x"],
  text: ["tile.text", "place.w", "place.h", "place.x"],
  image: ["image.file", "tile.src", "tile.alt", "tile.fit", "place.w", "place.h", "place.x"],
  page: ["dash.name", "dash.about", "page.pageBg", "page.wordFont", "page.gap"],
};
/** `parts` with the main boxes of a `kind` first, on the "Basics" tab. Every other box stays in its part, on that part's tab. */
function tabbedPanel(parts, kind) {
  const all = parts.flatMap(p => p.boxes), top = MAIN_BOXES[kind].map(set => all.find(box => box.set === set)).filter(Boolean);
  return [{ title: "Basics", tab: "Basics", boxes: top, more: parts.find(p => p.more)?.more },
    ...parts.map(({ title, tab = "Basics", boxes }) => ({ title, tab, boxes: boxes.filter(box => !top.includes(box)) }))];
}
// ---------------------------------------------------------------- what a box shows while nothing is chosen
const SAMPLE_HEAD = `<div class="dash-head"><div class="dash-words"><h3>A</h3><p class="dash-about">A</p></div></div>`, SAMPLE_FOOT = `<div class="table-meta dash-foot">A</div>`;
/** Stand-ins with no style of their own, one for each kind of tile: the theme's sizes and words' colors are read off them. */
const SAMPLES = {
  chart: SAMPLE_HEAD + SAMPLE_FOOT, image: SAMPLE_HEAD + SAMPLE_FOOT,
  number: `${SAMPLE_HEAD}<div class="dash-number"><b>1</b><div class="table-meta dash-change">1</div></div>${SAMPLE_FOOT}`,
  text: `<div class="dash-text"><h2>A</h2><h4>A</h4><p>A</p></div>`,
};
const PAGE_SAMPLE = { "#dash-about": ".dash-top p", wordFont: ".dash-top p", titleFont: ".dash-name" };
const computedHex = color => (color.startsWith("rgb(") ? `#${color.match(/\d+/g).map(n => Number(n).toString(16).padStart(2, "0")).join("")}` : "");
const tenth = n => Math.round(10 * n) / 10;
/** What an element shows for a control, as the control's box takes it: pixels at 100% text size, an option or a font's name. */
function readValue(control, node) {
  const style = getComputedStyle(node), raw = control.css.startsWith("--") ? "" : style.getPropertyValue(control.css);
  if (control.font) return [style.fontFamily.split(",")[0].replace(/["']/g, "")];
  if (control.kind === "number") return (raw.match(/[\d.]+/g) ?? []).map(px => tenth(px / (control.unit === "text" ? pageSettings.scale() : 1)));
  if (control.kind === "color") return [computedHex(raw)];
  if (control.css === "box-shadow") return [raw === "none" ? "none" : "Theme shadow"];
  if (control.css === "font-weight") return [raw];
  return [["center", "right"].includes(raw) ? raw : "left"];
}
/** One value, the range of several numbers, or a word for several of anything else. */
function together(values) {
  const found = [...new Set(values.filter(v => v !== "" && v !== undefined))];
  if (found.length < 2) return found[0] ?? "";
  return found.every(finite) ? `${Math.min(...found)}–${Math.max(...found)}` : "Varies";
}
/** The theme's value of every control that has one in the page's styles: by key, for one kind of tile or for the dashboard. */
function themeValues(kind) {
  const holder = document.createElement("div");
  holder.className = "dash-sample";
  holder.innerHTML = Object.entries(SAMPLES).map(([name, inside]) => `<article class="card dash-tile dash-is-${name}" data-kind="${name}">${inside}</article>`).join("")
    + `<div class="dash-top"><h2 class="dash-name">A</h2><p>A</p></div><div class="dash-filters">A</div>`;
  document.body.append(holder);
  const found = { gap: TILE_GAP, rowHeight: ROW_HEIGHT };
  for (const [part, controls] of Object.entries(TILE_STYLE)) for (const c of controls) {
    // words between the cards are not a card, so the dashboard's card settings do not reach them
    const kinds = (kind ? [kind] : Object.keys(STYLED_PARTS).filter(k => k !== "text" || part !== "Card")).filter(k => STYLED_PARTS[k].includes(part) && !c.not?.includes(k));
    const nodes = kinds.flatMap(k => { const tile = holder.querySelector(`[data-kind="${k}"]`); return c.at === "" ? [tile] : [...tile.querySelectorAll(c.at ?? "none")]; });
    if (c.css && (c.kind !== "color" || c.css === "color")) found[c.key] = together(nodes.flatMap(node => readValue(c, node)));
  }
  for (const c of PAGE_CONTROLS.filter(c => c.css && (c.kind !== "color" || c.css === "color"))) found[c.key] = together([...holder.querySelectorAll(PAGE_SAMPLE[c.key] ?? PAGE_SAMPLE[c.at] ?? c.at)].flatMap(node => readValue(c, node)));
  holder.remove();
  return { ...found, tableSize: 12.5, rowSpace: "standard" };   // set by no style an element can be asked for
}
/** The grid column a tile without one of its own is in; none where the tiles stand one under the other. */
function columnOf(node) {
  if (matchMedia("(max-width: 800px)").matches) return "Next free";   // the tiles stand one under the other
  const grid = $("dash-grid"), from = node.getBoundingClientRect().left - grid.getBoundingClientRect().left;
  return Math.round(TILE_COLUMNS * from / (grid.clientWidth + (dash.style.gap ?? TILE_GAP))) + 1;
}
/** What a chart setting shows when no chart on the dashboard has what it changes. */
function unusedChartDefault(key) {
  const none = { lineWidth: "No line charts", lineStyle: "Solid", pointSize: "No points", barWidth: "No bar charts", barCorner: "No bar charts", targetWidth: 1.5, axisSize: "11–12" };
  return key === "font" ? pageSettings.CHOICES.mono.options[pageSettings.value("mono")][0] : none[key] ?? "";
}
/** `parts` with every box that has nothing chosen or handed down showing what is on the page instead. */
function withDefaults(parts, card) {
  const theme = themeValues(card?.tile.kind);
  const charts = [...dash.cards.values()].filter(c => c.tile.kind === "chart").map(c => c.out?.auto?.drawn ?? {});
  const shown = box => {
    const [where, key] = box.set.split(".");
    if (box.set === "place.x") return columnOf(card.node);
    if (where !== "style" && where !== "page") return box.auto;
    if (box.inherited) return box.auto;
    if (where === "page" && CHART_STYLE_KEYS.has(key)) return box.kind === "color" ? box.auto : together(charts.map(drawn => drawn[key])) || unusedChartDefault(key);
    return box.kind === "color" && !HEX_COLOR.test(theme[key]) ? box.auto : theme[key] || box.auto;   // a swatch holds one color
  };
  return parts.map(part => ({ ...part, boxes: part.boxes.map(box => ({ ...box, auto: shown(box) ?? "" })) }));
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
  $("dash-format-tools").innerHTML = card ? `<button type="button" class="link" data-dash="page" data-tip="Change the settings that apply to every tile.">Whole dashboard</button><button type="button" class="link" data-do="styleAll" data-tip="Makes every tile follow this tile’s colors, sizes and lines.">Use this style for all tiles</button><button type="button" class="link" data-do="unstyle" data-tip="Removes this tile’s own styling, so it follows the dashboard.">Clear its style</button>`
    : `<span class="table-meta">Click a tile to change only that one.</span>`;
  renderBoxes($("dash-format-boxes"), withDefaults(card ? tabbedPanel(tileParts(card), card.tile.kind) : tabbedPanel(pageParts(open), "page"), card));
}
function selectTile(id) {
  // another tile's panel starts on its first tab, and a search of the last tile's boxes does not stay
  if (dash.selected !== id) Object.assign($("dash-format-boxes").dataset, { shape: "", tab: "" });
  dash.selected = id;
  for (const [tileId, { node }] of dash.cards) node.classList.toggle("selected", tileId === id);
  offerTyping(); placeTiles();   // an empty subtitle now shows, and may need height
  renderFormat();
  $("dash-format").scrollTop = 0;
  // not while words on the tile are being typed: the page would move under the pointer
  if (!document.activeElement?.dataset.typed) dash.cards.get(id)?.node.scrollIntoView({ block: "nearest" });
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
const BOX_CHANGES = {
  dash: (key, value) => (key === "name" ? renameDashboard(value) : changeDashboard(d => { d.about = value; })),
  page: (key, value) => changeDashboard(d => { d.style = withStyle(d.style, DASHBOARD_CONTROLS, key, value); }),
  tile: (key, value, id) => changeTile(id, t => (t.kind === "number" ? changedNumber(t, key, value) : { ...t, [key]: key === "src" ? value.trim() : value })),
  style: (key, value, id) => changeTile(id, t => ({ ...t, style: withStyle(t.style, TILE_CONTROLS, key, value, underStyle(dash.style, t.kind)) })),
  look: (key, value, id) => changeTile(id, t => ({ ...t, spec: { ...t.spec, opts: withLook(t.spec, { [key]: value }, cleanStyle(dash.style, CHART_STYLE)) } })),
  place: (key, value, id) => changeTile(id, t => (key === "x" ? { ...t, x: value === "" ? undefined : between(value, 1, TILE_COLUMNS) } : value === "" ? t : resizedTile(t, key === "w" ? value : t.w, key === "h" ? value : t.h))),
  ignore: (column, on, id) => changeTile(id, t => ({ ...t, ignores: [...(t.ignores ?? []).filter(c => c !== column), ...(on ? [column] : [])] })),
  format: (column, value, id) => changeTile(id, t => { const { [column]: before, ...others } = t.formats ?? {}; return { ...t, formats: value ? { ...others, [column]: value } : others }; }),
  field: (key, value, id) => changeTile(id, t => ({ ...t, spec: { ...t.spec, fields: { ...t.spec.fields, [key]: value } } })),
  drill: (n, value, id) => changeTile(id, t => { const levels = [t.drill?.[0] ?? "", t.drill?.[1] ?? ""].with(Number(n), value); return { ...t, drill: [...new Set(levels.filter(Boolean))] }; }),
};
function changeBox(set, value, id = dash.selected) {
  const dot = set.indexOf(".");
  BOX_CHANGES[set.slice(0, dot)](set.slice(dot + 1), value, id);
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
  changeTile(dash.selected, t => ({ ...t, src, alt: t.alt || file.name.replace(/\.\w+$/, "") }));
}
/** A tile without the colors and lines chosen for its own chart; its title and axes stay. */
function withoutChartStyle(tile) {
  if (!tile.spec?.opts.look) return tile;
  return { ...tile, spec: { ...tile.spec, opts: withLook(tile.spec, Object.fromEntries(CHART_STYLE.map(c => [c.key, ""]))) } };
}
/** Gives every tile the style of this one: the dashboard takes it, and the others drop their own choices for all that this kind of
    tile has. What only they have, such as the arrows of a number, stays. */
function styleAllLike(tile) {
  const drawn = tile.kind === "chart" && !TABLE_CHARTS.has(tile.spec.chart), look = drawn ? cleanStyle(tile.spec.opts.look, CHART_STYLE) : {};
  const shared = new Set(styledParts(tile).flatMap(([, controls]) => controls.map(c => c.key)));
  const follow = t => ({ ...(drawn ? withoutChartStyle(t) : t), style: Object.fromEntries(Object.entries(t.style ?? {}).filter(([key]) => !shared.has(key))) });
  changeDashboard(d => {
    d.style = { ...d.style, ...cleanStyle(tile.style, TILE_CONTROLS), ...look };
    d.tiles = d.tiles.map(t => (t.id === tile.id ? t : follow(t)));
  });
}
const clearStyle = tile => changeTile(tile.id, ({ style, ...t }) => withoutChartStyle(t));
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
  panel.addEventListener("click", ({ target }) => {
    if (target.dataset.tabPick) showTab($("dash-format-boxes"), target.dataset.tabPick);
    else if (target.dataset.auto) runAction(() => changeBox(target.dataset.auto, ""));
  });
  panel.addEventListener("keydown", e => {   // the arrow keys go along the tabs
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step || !e.target.dataset.tabPick) return;
    e.preventDefault();
    const tabs = [...e.target.parentElement.children], next = tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length];
    next.click(); next.focus();
  });
}
