/* The boxes a viewer fills in to style something: a color, a size, a choice, a tick or words. The Explorer's "Title and axes" and
   the Dashboard tab's Format panel are both made of them. */
// A style is { key: value } with only what the viewer chose. A list of controls says what it may hold, each one
// { key, label, kind, auto, options, min, max }: `auto` names the theme's color for it.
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
  auto: c.kind === "color" ? themeHex(under[c.key] ?? c.auto ?? "") : under[c.key] ?? "" }));

function boxHtml({ set, label, kind = "text", value = "", auto = "", options = [], min, max, hint = "" }) {
  const name = `data-set="${esc(set)}"`;
  if (kind === "check") return `<label class="check"><input type="checkbox" ${name}${value ? " checked" : ""}>${esc(label)}</label>`;
  if (kind === "color") return `<div class="color-box"><label class="check"><input type="color" ${name} value="${esc(value || auto)}">${esc(label)}</label><button type="button" class="link" data-auto="${esc(set)}" aria-label="${esc(label)}: automatic"${value ? "" : " hidden"}>Automatic</button></div>`;
  const note = hint && kind !== "text" ? `<span class="def">${esc(hint)}</span>` : "";
  if (kind === "select") return `<label class="field">${esc(label)}<select ${name}>${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>${note}</label>`;
  if (kind === "area") return `<label class="field">${esc(label)}<textarea ${name}>${esc(value)}</textarea>${note}</label>`;
  if (kind === "file") return `<label class="field">${esc(label)}<input type="file" ${name} accept="image/*">${note}</label>`;
  const limits = kind === "number" ? ` step="any"${min === undefined ? "" : ` min="${min}"`}${max === undefined ? "" : ` max="${max}"`}` : "";
  return `<label class="field">${esc(label)}<input type="${kind}"${limits} ${name} value="${esc(value)}" placeholder="${esc(auto === "" ? hint || (kind === "number" ? "Automatic" : "") : auto)}" autocomplete="off">${note}</label>`;
}
const boxValue = input => (input.type === "checkbox" ? input.checked : input.value);   // a space may be meant: " runs" after a number

/** Fills `root` with `parts`, each { title, open, boxes, more }. While the same boxes are on show only their values are renewed,
    so the one in use keeps the keyboard. */
function renderBoxes(root, all) {
  const parts = all.filter(p => p.boxes.length);
  const shape = JSON.stringify(parts.map(({ title, boxes, more }) => [title, more, boxes.map(({ value, auto, ...rest }) => rest)]));
  if (root.dataset.shape !== shape) {
    const opened = new Map([...root.querySelectorAll("details")].map(d => [d.dataset.part, d.open])), used = root.contains(document.activeElement) ? document.activeElement.dataset.set : null;
    root.innerHTML = parts.map(({ title, open, boxes, more = "" }) => `<details class="format-part" data-part="${esc(title)}"${opened.get(title) ?? open ? " open" : ""}><summary>${esc(title)}</summary><div class="group">${boxes.map(boxHtml).join("")}${more}</div></details>`).join("");
    root.dataset.shape = shape;
    if (used) root.querySelector(`[data-set="${CSS.escape(used)}"]`)?.focus();
    return;
  }
  for (const { set, kind = "text", value = "", auto = "", hint = "" } of parts.flatMap(p => p.boxes)) {
    const input = root.querySelector(`[data-set="${CSS.escape(set)}"]`);
    if (kind === "color") input.closest(".color-box").querySelector("[data-auto]").hidden = !value;
    if (kind === "file" || (input === document.activeElement && kind !== "color")) continue;
    if (kind === "check") input.checked = !!value; else input.value = kind === "color" ? value || auto : value;
    if (["text", "number"].includes(kind)) input.placeholder = auto === "" ? hint || (kind === "number" ? "Automatic" : "") : auto;
  }
}
