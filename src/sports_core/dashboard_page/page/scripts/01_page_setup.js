/* Runs first. It reads the list of tables the builder put in the page and the dashboard's own settings,
   and fills in the line under the title (how recent the data is, how many tables, how many rows). */
import { parquetRead } from "https://cdn.jsdelivr.net/npm/hyparquet@1.31.2/+esm";

const $ = id => document.getElementById(id);
const DATA = JSON.parse($("page-data").textContent);   // the list of tables and columns, put here by the builder
const SHORT_NAME = document.documentElement.dataset.dashboard;   // starts the name of everything this page saves in the browser
/* What one dashboard has different from the others. These are the values of a dashboard that says nothing; a dashboard changes
   them in its settings.toml (which arrives in DATA) or in a script of its own that runs before this one (PROJECT_SETTINGS). */
const SETTINGS = {
  title: document.title,
  example_table: DATA.tables[0].table,   // shown in hints such as "name tables like gold.games"
  data_file: DATA.data_file,             // the list of tables next to the page: a newer one means the data was rebuilt
  how_to_open: "Open the page through its own server, serve.py (START_HERE.md shows the command).",
  no_description: "No description yet: add one in column_descriptions.csv.",   // the help text of a column without one; "" shows none
  // the first visit
  first_chart: null,        // { table, across, up }: a line of the average of "up" for each value of "across"
  first_query: "",
  ready_dashboards: () => [],   // dashboards every viewer starts with: readyDashboard() in 31c_dashboard_editing.js says what one holds
  suggested_charts: {},     // { "gold.games": [{ label, chart, fields, opts }] }, offered before the page's own suggestions
  // what a click on a row of a dashboard's Rows table lists: { "gold.games": [{ title, table, match: [], columns: [[column, heading, format]] }] }.
  // The listed table holds its rows sorted by the first column of `match`; `format` is one of NUMBER_FORMATS, or left out.
  row_details: {},
  // notes and colors on charts
  season_notes: [],         // [{ season, label, date }]: dotted lines; "date" is the day it began, for charts with dates along the bottom
  season_notes_name: "season notes",
  team_colors: {},          // { "Team name": ["#first", "#second"] }
  team_aliases: {},         // { "Old name": "Name in team_colors" }
  team_colors_note: "",     // where the colors come from, such as " from nflverse"
  team_names_help: "The names must match team_colors in settings.toml.",
  // which columns say when a game was played and which game or person a row is about
  game_order: "date",       // "each team's games in date order"
  game_number_columns: names => {   // the columns that number a team's games, or null when the table cannot
    const first = choices => choices.find(name => names.includes(name));
    const season = first(["season"]), team = first(["team_id", "team"]), time = first(["game_start", "game_date"]), key = first(["game_id", "game_pk"]);
    return season && team && time && key ? { season, team, time, key } : null;
  },
  time_columns: ["game_start", "start_time", "game_date", "date"],   // Rows lists the newest first by the first of these it finds
  id_columns: [],           // and else by the largest season or one of these
  key_columns: ["season", "week", "game_id", "game_pk", "player_id", "team_id", "team", "opponent", "stat", "game_date", "date", "is_home",
    "home_team", "away_team", "player_name", "name"],   // what two results are likely to be matched on
  join_columns: ["gameid", "gamepk", "playerid", "teamid", "team"],   // the same for joining tables, best first, without _ and capitals
  date_join_warning: "every game that day gets the same rows. Match on the game's id where you can.",
  // the AI helper
  ai_subject: `the data in ${document.title}`,
  ai_background: "",        // what the model should know about the data, for example how far back it goes
  ai_table_help: "",        // and before it picks tables
  ai_example: "",           // a question to show in the empty box
  table_notes: {},          // { "gold.games": "one row per game" }
  query_notes: null,        // the same with more detail, for writing the query; null uses table_notes
  ai_tables_for: () => [],  // the tables a question is likely to need
  // the Compare tab (28a_side_by_side.js): each names a table with one row per player or team and season
  show_compare: false,
  compare_players: null,    // { table, name, id, season, statistics: [], lower_is_better: [] }: the first four are a table and its columns
  compare_teams: null,
  // for tabs of a dashboard's own
  sql_boxes: ["query"],     // the text boxes that hold SQL
  shared_lists: {},         // more lists serve.py keeps (23_saved_queries.js)
  worker_functions: [],     // more drawing functions for the helper program (29_every_point_scatter.js)
  ...DATA.settings, ...globalThis.PROJECT_SETTINGS,
};
const EXAMPLE_TABLE = SETTINGS.example_table;
const COMPRESSORS = { ZSTD: input => fzstd.decompress(input) };
const STORAGE_KEY = `${SHORT_NAME}-view-v1`;
const MAX_GROUPS = 8;          // series colors; the rest fold into "Other"
const MAX_CATEGORIES = 40;     // bars and boxes shown, most frequent first
const TABLE_ROWS = 500;
const ZONE = "America/New_York";   // every date and time on the page is shown in this time zone

const SCHEMAS = [...new Set(DATA.tables.map(t => t.schema))].join("|");   // the groups of tables, for finding table names in SQL
const TABLES = new Map(DATA.tables.map(t => [t.table, t]));
const MODELS_KEY = `${SHORT_NAME}-models-v1`;   // the viewer's joins and calculated columns, one table each
const dormantModels = [];   // stored models this page cannot load (damaged, or a table has gone): written back untouched
function usableModel(m) {
  try {
    return m.table.startsWith("model.") && typeof m.sql === "string" && m.columns.every(c => c.name && c.type && c.role) &&
      Array.isArray(m.spec.calcs) && m.spec.joins.every(j => Array.isArray(j.on) && Array.isArray(j.columns)) &&
      [m.spec.base, ...m.spec.joins.map(j => j.table)].every(t => TABLES.has(t));
  } catch (e) { return false; }
}
try {
  for (const m of JSON.parse(localStorage.getItem(MODELS_KEY) || "[]")) {
    if (usableModel(m)) TABLES.set(m.table, m);
    else if (m?.table) dormantModels.push(m);
  }
} catch (e) { /* storage unavailable or damaged */ }

// ---------------------------------------------------------------- masthead
(function masthead() {
  const rows = DATA.tables.reduce((s, t) => s + t.rows, 0);
  $("facts").innerHTML =
    `<div class="times">` +
    (DATA.latest ? `<span id="data-through">${esc(DATA.latest.label)} ${esc(DATA.latest.date)}</span>` : "") +
    (DATA.games_through ? `<span id="games-through">Games through ${esc(DATA.games_through)}</span>` : "") +
    `<span id="last-refreshed">Last refreshed ${esc(refreshedText(DATA.built))}</span>` +
    (DATA.last_checked ? `<span id="last-checked">Last checked ${esc(DATA.last_checked)}</span>` : "") +
    `</div>` +
    `<span><b>${DATA.tables.length}</b> table${DATA.tables.length === 1 ? "" : "s"}</span>` +
    `<span><b>${rows >= 1e6 ? `${(rows / 1e6).toFixed(1)}M` : rows.toLocaleString()}</b> rows</span>`;
  $("example-table").textContent = EXAMPLE_TABLE;
  if (SETTINGS.ai_example) $("ask-question").placeholder += `, e.g. ${SETTINGS.ai_example}`;
  const facts = $("facts");
  const fit = () => {
    facts.style.fontSize = "";
    const room = facts.clientWidth / facts.scrollWidth;
    if (room < 1) facts.style.fontSize = `${parseFloat(getComputedStyle(facts).fontSize) * room * 0.99}px`;
  };
  // the window's width, then the theme, fonts and text size set on the root element, then late web fonts
  new ResizeObserver(() => requestAnimationFrame(fit)).observe(facts.parentElement);
  new MutationObserver(fit).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "data-text"] });
  document.fonts.addEventListener("loadingdone", fit);
  const out = DATA.left_out;
  $("left-out").hidden = !out.length;
  $("left-out").innerHTML = `<summary>Tables left out: ${out.length}</summary><ul>` +
    out.map(t => `<li><code>${esc(t.table)}</code> · ${t.rows === null ? "" : `${counted(t.rows, "row")}. `}${esc(t.reason)}</li>`).join("") + "</ul>";
})();

/** When the snapshot was exported, in Eastern time: "12/16/2026 1:35 PM EST". */
function refreshedText(built) {
  return new Date(built).toLocaleString("en-US", { timeZone: ZONE, month: "2-digit", day: "2-digit", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(",", "");
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

