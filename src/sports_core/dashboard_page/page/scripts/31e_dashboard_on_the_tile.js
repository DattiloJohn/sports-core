/* Changing a dashboard on the page itself while it is edited: its name, a tile's title and subtitle, and a text's words are
   typed where they stand. */
// ---------------------------------------------------------------- what can be typed on
/** Makes `node` typeable as the box `set` of the Format panel, or plain again without one. */
function typeHere(node, set, hint) {
  if (!set) { node.removeAttribute("contenteditable"); delete node.dataset.typed; return; }
  node.setAttribute("contenteditable", "plaintext-only");
  Object.assign(node.dataset, { typed: set, hint });
}
/** Offers the words of the open dashboard and of its tiles for typing while editing. An empty subtitle shows on the selected tile. */
function offerTyping() {
  const open = openDashboard(), on = dash.editing && !!open;
  typeHere($("dash-name"), on && "dash.name", "Name");
  typeHere($("dash-about"), on && "dash.about", "What it is for");
  $("dash-about").hidden = !on && !open?.about;
  for (const [id, { tile, node }] of dash.cards) {
    if (tile.kind === "text") continue;
    const about = node.querySelector(".dash-about"), selected = on && dash.selected === id;
    typeHere(node.querySelector("h3"), on && (tile.kind === "chart" ? "look.title" : "tile.title"), selected ? "Add a title" : "");
    typeHere(about, on && "tile.about", "Add a subtitle");
    about.hidden = !tile.about && !selected;
  }
}
/** A text tile's words as they are written, in place of the drawn ones. */
function typeText({ tile, body }) {
  if (body.querySelector("textarea")) return;
  const area = document.createElement("textarea");
  Object.assign(area, { className: "dash-typing", value: tile.text, rows: tile.text.split("\n").length + 1, ariaLabel: "Text" });
  Object.assign(area.dataset, { typed: "tile.text", was: tile.text });
  body.replaceChildren(area);
  placeTiles();
  area.focus();
}
const typedIn = node => (node.tagName === "TEXTAREA" ? node.value : node.textContent.trim());
/** Keeps what was typed, when it differs from what was there. */
function keepTyped(node) {
  const { typed: set, was } = node.dataset, now = typedIn(node), id = node.closest(".dash-tile")?.dataset.id;
  if (now === was) { if (set === "tile.text") { node.parentElement.innerHTML = textHtml(was); placeTiles(); } return; }
  node.dataset.was = now;
  changeBox(set, now, id);
  if (set === "dash.name") node.textContent = dash.name;   // a name that is taken or empty is not used
}
function listenInPlace(panel) {
  panel.addEventListener("focusin", ({ target }) => {
    if (!target.dataset.typed) return;
    if (target.tagName !== "TEXTAREA") target.dataset.was = typedIn(target);
    const id = target.closest(".dash-tile")?.dataset.id ?? "";
    if (dash.selected !== id) selectTile(id);
  });
  panel.addEventListener("focusout", ({ target }) => { if (target.dataset.typed) runAction(() => keepTyped(target)); });
  panel.addEventListener("keydown", e => {
    const { typed, was } = e.target.dataset;
    if (!typed || (e.key !== "Escape" && (e.key !== "Enter" || typed === "tile.text"))) return;
    e.preventDefault();
    if (e.key === "Escape") e.target[e.target.tagName === "TEXTAREA" ? "value" : "textContent"] = was;
    e.target.blur();
  });
  $("dash-grid").addEventListener("click", ({ target }) => {
    const card = dash.cards.get(target.closest(".dash-tile")?.dataset.id);
    if (dash.editing && card?.tile.kind === "text" && target.closest(".dash-body") && !target.closest("a")) typeText(card);
  });
}
