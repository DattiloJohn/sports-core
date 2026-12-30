/* The boxes a viewer fills in to style something: a color, a size, a choice, a tick or words. The Explorer's "Title and axes" and
   the Dashboard tab's Format panel are both made of them. */
// A style is { key: value } with only what the viewer chose. A list of controls says what it may hold, each one
// { key, label, help, kind, auto, options, min, max }: `help` is its tooltip, `auto` names the theme's color for it. A box shows
// its `auto` where nothing is chosen.
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const STYLE_VALUES = {
  color: v => (HEX_COLOR.test(v) ? v : undefined),
  number: (v, { min, max }) => (v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Math.min(max, Math.max(min, Number(v)))),
  select: (v, { options }) => (options.some(([value]) => value === v) && v !== "" ? v : undefined),
  check: v => (typeof v === "boolean" ? v : undefined),
  text: v => (typeof v === "string" ? v.slice(0, 40) : undefined),
};
/** What of `style` its controls allow. A style from a file or another viewer goes through here before it reaches the page. */
function cleanStyle(style, controls) {
  const kept = controls.map(c => [c.key, style && Object.hasOwn(style, c.key) ? STYLE_VALUES[c.kind](style[c.key], c) : undefined]);
  return Object.fromEntries(kept.filter(([, v]) => v !== undefined));
}
/** `style` with one value changed; "" gives it back to `under`, the style it lies over. */
function withStyle(style, controls, key, value, under = {}) {
  const { [key]: before, ...others } = style ?? {};
  return value === "" || (value === false && !under[key]) ? others : { ...others, ...cleanStyle({ [key]: value }, controls) };
}
/** A theme's color as the #rrggbb a color box needs. */
function themeHex(name) {
  if (!name.startsWith("--")) return HEX_COLOR.test(name) ? name : "#888888";
  const value = token(name), parts = value.match(/^(\d+),\s*(\d+),\s*(\d+)$/);
  return parts ? `#${parts.slice(1).map(n => Number(n).toString(16).padStart(2, "0")).join("")}` : HEX_COLOR.test(value) ? value : "#888888";
}
/** The boxes for a style's controls. `set` is what stands before the key in a box's name, `under` the style below this one. */
const styleBoxes = (set, controls, style = {}, under = {}) => controls.map(c => ({ ...c, set: `${set}.${c.key}`, value: style[c.key] ?? (c.kind === "check" ? under[c.key] : "") ?? "",
  auto: c.kind === "color" ? themeHex(under[c.key] ?? c.auto ?? "") : under[c.key] ?? "", inherited: under[c.key] !== undefined }));

/** Whether every word typed is somewhere in `name`, in any case. */
const matchesSearch = (name, typed) => typed.toLowerCase().split(/\s+/).every(word => name.toLowerCase().includes(word));
/** A setting's name, with what it means to read on hover. */
const tipped = (label, help) => (help ? `<span class="tip" data-tip="${esc(help)}">${esc(label)}</span>` : esc(label));
/** A long list with a box above it that narrows it to what is typed. */
const findList = (label, select, help) => `<div class="field">${tipped(label, help)}<input type="search" data-find placeholder="Search" aria-label="${esc(label)}: search" autocomplete="off">${select}</div>`;
/** Narrows the list under a search box. A list in the Format panel changes nothing until a line of it is chosen; a list in a
    dialog takes the first match, so that what is chosen is always on show. */
function narrowList(search) {
  const select = search.parentElement.querySelector("select"), chosen = select.value;
  select.all ??= [...select.options];
  select.replaceChildren(...select.all.filter(o => !o.value || matchesSearch(o.text, search.value)));
  select.value = chosen;
  if (select.dataset.set) return;
  if (select.selectedIndex < 0 || (search.value && !select.value)) select.value = [...select.options].find(o => o.value)?.value ?? "";
  if (select.value !== chosen) select.dispatchEvent(new Event("change"));
}

/** A list's line for keeping the default names that default. */
const keepsDefault = ([value]) => value === "" || value === "auto";
function optionLabel(line, { auto = "", options }) {
  const [value, label] = line;
  return !keepsDefault(line) || auto === "" ? label : `${options.find(([v]) => v === String(auto))?.[1] ?? auto} (default)`;
}
const placeholderOf = ({ auto = "", hint = "" }) => (auto === "" ? hint : auto);
/** A box's tooltip. A date box cannot show a default, and a range of defaults needs words. */
function tipOf({ kind, auto = "", help = "" }) {
  if (!help) return "";
  if (kind === "date" && auto !== "") return `${help} Now: ${auto}.`;
  return String(auto).includes("–") ? `${help} Default: ${String(auto).replace("–", " to ")}, depending on where it is used.` : help;
}

function boxHtml(box) {
  const { set, label, kind = "text", value = "", auto = "", options = [], min, max, hint = "", help = "", find = false } = box;
  const name = `data-set="${esc(set)}"`;
  if (kind === "check") return `<label class="check"><input type="checkbox" ${name}${value ? " checked" : ""}>${tipped(label, help)}</label>`;
  if (kind === "color") return `<div class="color-box"><label class="check"><input type="color" ${name} value="${esc(value || auto)}">${tipped(label, help)}</label><button type="button" class="link" data-auto="${esc(set)}" data-tip="Go back to the default color." aria-label="${esc(label)}: reset"${value ? "" : " hidden"}>Reset</button></div>`;
  const note = hint && ["select", "area", "file"].includes(kind) ? `<span class="def">${esc(hint)}</span>` : "";
  if (kind === "select") {
    const lines = options.map(line => `<option value="${esc(line[0])}"${line[0] === value ? " selected" : ""}>${esc(optionLabel(line, box))}</option>`).join("");
    return find ? findList(label, `<select ${name} size="7" aria-label="${esc(label)}">${lines}</select>`, help) : `<label class="field">${tipped(label, help)}<select ${name}>${lines}</select>${note}</label>`;
  }
  if (kind === "area") return `<label class="field">${tipped(label, help)}<textarea ${name}>${esc(value)}</textarea>${note}</label>`;
  if (kind === "file") return `<label class="field">${tipped(label, help)}<input type="file" ${name} accept="image/*">${note}</label>`;
  const limits = kind === "number" ? ` step="any"${min === undefined ? "" : ` min="${min}"`}${max === undefined ? "" : ` max="${max}"`}` : "";
  return `<label class="field">${tipped(label, tipOf(box))}<input type="${kind}"${limits} ${name} value="${esc(value)}" placeholder="${esc(placeholderOf(box))}" autocomplete="off">${note}</label>`;
}
const boxValue = input => (input.type === "checkbox" ? input.checked : input.value);   // a space may be meant: " runs" after a number

const TAB_HELP = {
  Basics: "The settings changed most often.", Chart: "Axes, target line, value labels and series colors.", Data: "What the number measures and how it is written.", Table: "How this table writes its numbers, rows and colors.",
  Style: "Colors, sizes and the card of this tile.", Filters: "The filters and clicks that reach this tile.", Look: "Fonts, spacing, title and filter bar of the dashboard.",
  Charts: "Defaults for every chart on this dashboard.", Tiles: "Defaults for every tile on this dashboard.",
};
/** Parts that each name a `tab`: a row of tabs, and under it the parts of each. */
function tabsHtml(parts, tabs, inside) {
  const section = tab => part => `<section class="format-section">${part.title === tab ? "" : `<h3>${esc(part.title)}</h3>`}${inside(part)}</section>`;
  return `<div class="under-tabs" role="tablist">${tabs.map(tab => `<button type="button" role="tab" data-tab-pick="${esc(tab)}" data-tip="${esc(TAB_HELP[tab] ?? "")}">${esc(tab)}</button>`).join("")}</div>`
    + tabs.map(tab => `<div role="tabpanel" data-tab-panel="${esc(tab)}">${parts.filter(p => p.tab === tab).map(section(tab)).join("")}</div>`).join("");
}
/** Shows one tab of a box with tabs; the first where the box has no tab of that name. */
function showTab(root, name) {
  const buttons = [...root.querySelectorAll("[data-tab-pick]")];
  root.dataset.tab = buttons.some(b => b.dataset.tabPick === name) ? name : buttons[0]?.dataset.tabPick ?? "";
  for (const button of buttons) button.setAttribute("aria-selected", String(button.dataset.tabPick === root.dataset.tab));
  for (const panel of root.querySelectorAll("[data-tab-panel]")) panel.hidden = panel.dataset.tabPanel !== root.dataset.tab;
}

/** Fills `root` with `parts`, each { title, open, boxes, more, tab }: folding parts, or tabs where the parts name them. While the same boxes are on show only their values are renewed,
    so the one in use keeps the keyboard. */
function renderBoxes(root, all) {
  const parts = all.filter(p => p.boxes.length);
  const shape = JSON.stringify(parts.map(({ title, boxes, more, tab }) => [title, more, tab, boxes.map(({ value, auto, ...rest }) => rest)]));
  if (root.dataset.shape !== shape) {
    const opened = new Map([...root.querySelectorAll("details")].map(d => [d.dataset.part, d.open])), used = root.contains(document.activeElement) ? document.activeElement.dataset.set : null;
    const inside = ({ boxes, more = "" }) => `<div class="group">${boxes.map(boxHtml).join("")}${more}</div>`;
    const tabs = [...new Set(parts.map(p => p.tab).filter(Boolean))];
    root.innerHTML = tabs.length ? tabsHtml(parts, tabs, inside)
      : parts.map(part => `<details class="format-part" data-part="${esc(part.title)}"${opened.get(part.title) ?? part.open ? " open" : ""}><summary>${esc(part.title)}</summary>${inside(part)}</details>`).join("");
    if (tabs.length) showTab(root, root.dataset.tab);
    root.dataset.shape = shape;
    if (used) root.querySelector(`[data-set="${CSS.escape(used)}"]`)?.focus();
    return;
  }
  for (const box of parts.flatMap(p => p.boxes)) {
    const { set, kind = "text", value = "", auto = "", options = [] } = box;
    const input = root.querySelector(`[data-set="${CSS.escape(set)}"]`);
    if (kind === "color") input.closest(".color-box").querySelector("[data-auto]").hidden = !value;
    const kept = kind === "select" && options.find(keepsDefault), line = kept && input.querySelector(`option[value="${kept[0]}"]`);
    if (line) line.textContent = optionLabel(kept, box);
    const name = input.closest(".field, .check, .color-box").querySelector(".tip");
    if (name) name.dataset.tip = tipOf(box);
    if (kind === "file" || (input === document.activeElement && kind !== "color")) continue;
    if (kind === "check") input.checked = !!value; else input.value = kind === "color" ? value || auto : value;
    if (["text", "number"].includes(kind)) input.placeholder = placeholderOf(box);
  }
}
