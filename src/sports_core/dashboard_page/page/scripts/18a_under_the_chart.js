/* The box under the chart: Summary, Rows, Chart board, Join tables and SQL. One is open at a time, and only that one is drawn. */
// ---------------------------------------------------------------- under the chart
const ROWS_SHOWN = 100;
let rowsInUse = null;   // the columns of the chart on show, what each is, and the rows that pass the filters; null without a chart

/** The first rows behind the chart on show, in the table's own order. */
function renderRows() {
  if ($("rows-card").hidden) return;
  $("rows-note").hidden = !rowsInUse;
  if (!rowsInUse) { $("rows-body").innerHTML = ""; return; }
  const { cols, keep, infos } = rowsInUse;
  $("rows-count").textContent = keep.length > ROWS_SHOWN
    ? `The first ${ROWS_SHOWN} of ${keep.length.toLocaleString()} rows behind this chart, in the table’s order.` : `The ${counted(keep.length, "row")} behind this chart.`;
  $("rows-body").innerHTML = dataTable(
    infos.map(c => [`<code data-col="${esc(c.name)}">${esc(c.name)}</code>`, c.role === "numeric"]),
    keep.slice(0, ROWS_SHOWN).map(i => infos.map(c => esc(fmtCell(cols[c.name][i], c.role, isZoned(c.type))))));
}
/** Keeps the numbers behind the chart on show and writes them under it; without any, both tables are emptied. */
function showNumbers(cols = null, keep = [], names = []) {
  rowsInUse = cols && { cols, keep, infos: names.filter(n => cols[n]).map(columnInfo) };
  if (cols) renderSummary(cols, keep, names); else $("summary").innerHTML = "";
  renderRows();
}

const DRAWN_WHEN_OPENED = { "rows-card": renderRows, "board-card": renderBoard, "model-card": renderModelCard };
$("under-tabs").addEventListener("click", e => {
  const opened = e.target.closest("[role=tab]"); if (!opened) return;
  for (const tab of $("under-tabs").children) {
    tab.setAttribute("aria-selected", String(tab === opened));
    $(tab.getAttribute("aria-controls")).hidden = tab !== opened;
  }
  DRAWN_WHEN_OPENED[opened.getAttribute("aria-controls")]?.();
});
$("see-all-rows").addEventListener("click", () => {
  state.chart = "table";
  renderControls(); render();
});
