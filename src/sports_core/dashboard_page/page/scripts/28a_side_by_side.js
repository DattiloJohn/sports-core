/* Two players or two teams side by side: a line for each statistic, with a bar for where each of them ranks that season.
   It also holds the pieces every percentile card is made of: the bar, its colors and the words above it. */
const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

// blue (0) through grey (50) to red (100); one violet for a statistic that is neither good nor bad
const percentileColor = (pct, neutral) => neutral ? "var(--pc-neutral)"
  : `color-mix(in srgb, var(${pct >= 50 ? "--pc-high" : "--pc-low"}) ${Math.round(Math.abs(pct - 50) * 2)}%, var(--pc-mid))`;

/** The percentile bar: a dot with the number when qualified, a faded bar (flagged on request) otherwise. */
function percentileTrack(pct, neutral, qualified, flag = false) {
  if (pct === null) return `<span class="pc-none">not ranked</span>`;
  const color = percentileColor(pct, neutral);
  const bar = `<span class="pc-bar${qualified ? "" : " faded"}" style="width:${pct}%;background:${color}"></span>`;
  if (!qualified) return flag ? `${bar}<span class="pc-flag">Not qualified</span>` : bar;
  return `${bar}<span class="pc-dot${pct >= 100 ? " wide" : ""}" style="left:clamp(calc(12px * var(--text-scale)), ${pct}%, calc(100% - 12px * var(--text-scale)));border-color:${color}">${pct}</span>`;
}
const cardScale = () => `<div class="pc-scale" aria-hidden="true"><span></span><span class="marks">` +
  `<span><i style="background:var(--pc-low)"></i>POOR</span><span><i style="background:var(--pc-mid)"></i>AVERAGE</span>` +
  `<span>GREAT<i style="background:var(--pc-high)"></i></span></span><span></span></div>`;

/** Where `value` ranks among `values`, from 1 to 100: the share of them it beats, with ties counted half. */
function percentileAmong(values, value, lowerIsBetter) {
  const held = values.filter(finite), below = held.filter(v => v < value).length, level = held.filter(v => v === value).length;
  const share = (below + level / 2) / held.length;
  return Math.max(1, Math.min(100, Math.round(100 * (lowerIsBetter ? 1 - share : share))));
}

/** The card of two rows of `everyone` beside each other. `pair` is [[title, row], [title, row]]; each of `statistics` is
 *  { key, label, section, lower, show }: its column, its name, its heading, whether lower is better and how to write a value. */
function twoSideBySide(everyone, pair, statistics) {
  const line = (title, row, { key, label, lower, show = fmt }) => {
    const value = row[key], held = finite(value), text = held ? show(value) : "—";
    const pct = held ? percentileAmong(everyone.map(r => r[key]), value, lower) : null;
    const about = `${label} · ${title}: ${held ? `${text} · ${ordinal(pct)} percentile${lower ? " (lower is better)" : ""}` : "not held"}`;
    return `<div class="pc-row" tabindex="0" title="${esc(about)}" aria-label="${esc(about)}"><span class="pc-label">${esc(label)}</span>` +
      `<span class="pc-track">${held ? percentileTrack(pct, false, true) : `<span class="pc-none">not held</span>`}</span><span class="pc-value">${esc(text)}</span></div>`;
  };
  const column = ([title, row]) => `<div><div class="pc-title">${esc(title)}</div>${cardScale()}` +
    [...Map.groupBy(statistics, s => s.section)].map(([heading, part]) =>
      (heading ? `<div class="pc-section">${esc(heading)}</div>` : "") + part.map(s => line(title, row, s)).join("")).join("") + `</div>`;
  return `<div class="pc versus"><div class="pc-columns">${pair.map(column).join("")}</div></div>`;
}

// ---------------------------------------------------------------- the Compare tab
// For a dashboard whose settings name a table with one row per player (or team) and season.
const COMPARED = {   // what the viewer chose of each kind: the season and the two names
  players: { label: "Players", one: "player", season: "", picked: [] },
  teams: { label: "Teams", one: "team", season: "", picked: [] },
};
const compareSettings = kind => SETTINGS[`compare_${kind}`];
let comparedKind = Object.keys(COMPARED).find(kind => TABLES.has(compareSettings(kind)?.table)) ?? "players";

/** The statistics compared: the ones the settings name, or every number in the table that is not the season or an id. */
function comparedStatistics({ table, season, statistics, lower_is_better }) {
  const numbers = TABLES.get(table).columns.filter(c => c.role === "numeric" && c.name !== season && !/(^|_)id$/i.test(c.name)).map(c => c.name);
  return (statistics.length ? statistics : numbers)
    .map((name, n) => ({ name, key: `s${n}`, label: name.replaceAll("_", " "), lower: lower_is_better.includes(name) }));
}

/** The seasons in the table, the latest first; one empty season when it has no season column. */
const seasonsToCompare = ({ table, season }) => !season ? [""] : cached(`compare-seasons|${table}`, async () => (await snapshotRows(
  `SELECT CAST(${q(season)} AS VARCHAR) AS season FROM ${tableRef(table)} WHERE ${q(season)} IS NOT NULL GROUP BY ${q(season)} ORDER BY ${q(season)} DESC`)).map(r => r.season));

/** Everyone of a season by name, each with a label no one else has: two of the same name have their id added. */
const comparedRows = (settings, season, statistics, one) => cached(`compare|${settings.table}|${season}`, async () => {
  const { table, name, id } = settings;
  const rows = await snapshotRows(`SELECT CAST(${q(id || name)} AS VARCHAR) AS id, CAST(${q(name)} AS VARCHAR) AS name,
      ${statistics.map(s => `CAST(${q(s.name)} AS DOUBLE) AS ${s.key}`).join(", ")}
    FROM ${tableRef(table)}
    WHERE ${q(name)} IS NOT NULL${settings.season ? ` AND CAST(${q(settings.season)} AS VARCHAR) = '${season.replaceAll("'", "''")}'` : ""}
    ORDER BY 2, 1`);
  const twice = rows.find((row, i) => rows[i - 1]?.id === row.id);
  if (twice) throw new Error(`${table} has more than one row for ${twice.name}${season && ` in ${season}`}. A comparison needs one row per ${one} and season.`);
  const same = Map.groupBy(rows, row => row.name);
  return rows.map(row => ({ ...row, label: same.get(row.name).length > 1 ? `${row.name} · ${row.id}` : row.name }));
});

/** What is under the tab's heading: the season's names to choose from, and the card of the two chosen. */
async function compareCard(kind) {
  const chosen = COMPARED[kind], settings = compareSettings(kind);
  if (!TABLES.has(settings.table)) return ["", `To compare ${kind}, name a table under [compare_${kind}] in settings.toml.`];
  const seasons = await seasonsToCompare(settings), statistics = comparedStatistics(settings);
  if (!seasons.includes(chosen.season)) chosen.season = seasons[0] ?? "";
  const everyone = await comparedRows(settings, chosen.season, statistics, chosen.one);
  const found = [0, 1].map(n => everyone.find(row => row.label.toLowerCase() === (chosen.picked[n] ?? everyone[n]?.label ?? "").trim().toLowerCase()));
  const box = (n, label) => `<label class="field grow">${label}<input type="search" name="${n}" list="compare-names" autocomplete="off"
    placeholder="Type a name" value="${esc(found[n]?.label ?? chosen.picked[n] ?? "")}"></label>`;
  const fields = box(0, `First ${chosen.one}`) + box(1, `Second ${chosen.one}`) +
    (settings.season ? `<label class="field season">Season<select name="season">${seasons.map(s => `<option${s === chosen.season ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>` : "") +
    `<datalist id="compare-names">${everyone.map(row => `<option value="${esc(row.label)}"></option>`).join("")}</datalist>`;
  const missing = found.findIndex(row => !row);
  if (missing >= 0) return [fields, `${chosen.picked[missing] ? `No ${chosen.one} named “${chosen.picked[missing]}”` : `Choose the ${["first", "second"][missing]} ${chosen.one}`}${chosen.season && ` in ${chosen.season}`}. Pick a name from the list.`];
  const against = `Percentiles rank against ${counted(everyone.length, chosen.one)}${chosen.season && ` of ${chosen.season}`}`;
  return [fields, "", `${twoSideBySide(everyone, found.map(row => [row.label, row]), statistics)}<div class="pc-key"><span>${esc(against)}</span></div>`];
}
async function drawCompare(panel) {
  const kind = comparedKind, focused = panel.contains(document.activeElement) ? document.activeElement.name : null;
  const [fields, message, card = ""] = await compareCard(kind).catch(error => ["", error.message]);
  if (kind !== comparedKind) return;   // another kind was chosen meanwhile
  panel.innerHTML = `<div class="stage"><div class="card"><h2>Compare</h2><div class="pc-controls">
    <label class="field role">Compare<select name="kind">${Object.entries(COMPARED).map(([key, { label }]) =>
      `<option value="${key}"${key === kind ? " selected" : ""}>${label}</option>`).join("")}</select></label>${fields}</div>
    <div class="status" role="status">${esc(message)}</div>${card}</div></div>`;
  panel.querySelector(`[name="${focused}"]`)?.focus();
  panel.onchange = ({ target: { name, value } }) => {
    if (name === "kind") comparedKind = value;
    else if (name === "season") COMPARED[kind].season = value;
    else COMPARED[kind].picked[name] = value;
    drawCompare(panel);
  };
}
if (SETTINGS.show_compare) addTab("Compare", drawCompare);
