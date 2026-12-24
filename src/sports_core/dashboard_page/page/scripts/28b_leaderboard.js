/* The Leaderboard tab: one table, a row per player and a column per statistic, colored by percentile.
   A dashboard that wants it adds the tab and calls leaderboard() with a `source`, which says where its cards are:
     kinds        [["QB", "Quarterbacks"], …], the choices of the first menu
     stats        kind => the statistics in card order: { stat, label, section, direction, more }; `more` lists its group in the “More groups” menu
     seasons      kind => the seasons, newest first
     cells        ({ kind, season, stats }) => SQL with one row per value: season, id, name, stat, direction, value,
                  percentile, qualified, `aside` (true: ranked after the others) and whatever `facts` shows. `season` 0 is every season
     facts        kind => the columns between the name and the statistics: [title, is it a number, row => HTML]
     link, write  (row, kind) => the name as HTML; (row, stat) => the value as text
     noun         (kind, many) => what one row is, such as "hitter", or "hitters" when there are many
     everyone     kind => whether there is no qualifying minimum (teams) */
const MOST_LEADERS = 1000;   // rows drawn at a time

/** SQL: the rows ranked by one statistic, best first, with every value the table shows. `worst` turns the order around, not the places. */
function rankedCellsSql({ cells, sort, qualified, worst = false, limit }) {
  const value = "round(value, 9)";   // equal rates share a place whatever their last bits
  const best = `CASE WHEN direction = 'lower' THEN ${value} ELSE -${value} END`;
  return `WITH cells AS MATERIALIZED (${cells}),
    ranked AS (SELECT season, id, CAST(rank() OVER (ORDER BY aside, ${best}) AS INTEGER) AS place,
        CAST(row_number() OVER (ORDER BY aside, ${best}${worst ? " DESC" : ""}, season DESC, name, id) AS INTEGER) AS line,
        CAST(count(*) OVER () AS INTEGER) AS total, CAST(count(*) OVER (PARTITION BY aside, ${value}) AS INTEGER) AS level
      FROM cells WHERE stat = '${sort.replaceAll("'", "''")}'${qualified ? " AND qualified" : ""})
    SELECT ranked.place, ranked.line, ranked.total, ranked.level, cells.* FROM ranked JOIN cells USING (season, id)
    WHERE line <= ${limit} ORDER BY line`;
}

function leaderboard(source) {
  const chosen = { kind: source.kinds[0][0], wantedSeason: null, season: null, section: null, sort: null, worst: false, qualified: true, limit: 0, shown: MOST_LEADERS };
  let turn = 0, missing = "", keepTop = false;   // missing: what was asked for and has no values; keepTop: more rows are being added below
  $("leaderboard-panel").innerHTML = `<div class="card">
    <div class="lb-head"><h2>Leaderboard</h2>
      <div class="pc-controls" id="lb-controls">
        <label class="field role">Card<select id="lb-kind">${source.kinds.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("")}</select></label>
        <label class="field grow">Sort by<select id="lb-sort"></select></label>
        <label class="field season">Season<select id="lb-season"></select></label>
        <label class="field season">Rows<select id="lb-limit"><option value="0">All</option>${[10, 25, 50, 100].map(n => `<option>${n}</option>`).join("")}</select></label>
        <label class="lb-check" id="lb-qualified-field"><input type="checkbox" id="lb-qualified" checked> Qualified only</label>
      </div></div>
    <div class="lb-groups" id="lb-groups" role="group" aria-label="Groups of statistics"></div>
    <div class="status" id="lb-status" role="status"></div>
    <div id="lb-body"></div>
    <div class="pc-key"><span><i class="lb-scale"></i>worse than most … better than most</span>
      <span><i class="dot" style="background:var(--pc-neutral)"></i>neither good nor bad</span>
      <span>Small number: percentile, from 0 to 100</span>
      <span id="lb-pale">Pale: below the qualifying minimum (†)</span>
      <span>Click a column to sort by it, again to turn it around</span></div></div>`;

  /** How many players hold each statistic that season: a group nobody has a value in is left out. */
  const held = () => cached(`lb-held|${chosen.kind}|${chosen.season}|${chosen.qualified}`, async () => new Map((await snapshotRows(
    `SELECT stat, CAST(count(*) AS INTEGER) AS n FROM (${source.cells({ kind: chosen.kind, season: chosen.season })})
      ${chosen.qualified ? "WHERE qualified" : ""} GROUP BY stat`)).map(r => [r.stat, r.n])));

  async function draw() {
    const mine = ++turn, late = () => mine !== turn;
    $("lb-status").textContent = "Loading…";
    try {
      const [stats, seasons] = await Promise.all([source.stats(chosen.kind), source.seasons(chosen.kind)]);
      if (late()) return;
      // the season asked for; the latest when none was, or when this kind has no such season
      chosen.season = chosen.wantedSeason === 0 || seasons.includes(chosen.wantedSeason) ? chosen.wantedSeason : seasons[0];
      const counts = await held();
      if (late()) return;
      const sections = Map.groupBy(stats.filter(s => counts.has(s.stat)), s => s.section);
      const lost = !sections.has(chosen.section) ? chosen.section : stats.find(s => s.stat === chosen.sort && !counts.has(s.stat))?.label;
      missing = lost ? `${lost} has no values here · ` : "";
      if (!sections.has(chosen.section)) chosen.section = sections.keys().next().value ?? null;
      const columns = sections.get(chosen.section) ?? [];
      if (!columns.some(s => s.stat === chosen.sort)) Object.assign(chosen, { sort: columns[0]?.stat ?? null, worst: false });
      showChoices(sections, seasons);
      if (!columns.length) {
        $("lb-body").innerHTML = "";
        const strict = chosen.qualified && !source.everyone(chosen.kind);
        $("lb-status").textContent = `No ${strict ? "qualified " : ""}${source.noun(chosen.kind)} has a value${chosen.season ? ` in ${chosen.season}` : ""}.` +
          (strict ? " Untick “Qualified only” to see everyone." : "");
        return;
      }
      const limit = chosen.limit || chosen.shown;
      const rows = await snapshotRows(rankedCellsSql({ ...chosen, limit, cells: source.cells({ kind: chosen.kind, season: chosen.season, stats: columns.map(s => s.stat) }) }));
      if (!late()) showTable(columns, rows, limit);
    } catch (error) {
      if (!late()) { $("lb-body").innerHTML = ""; $("lb-status").textContent = `The leaderboard could not be read: ${error.message}`; }
    }
  }

  function showChoices(sections, seasons) {
    const inUse = $("lb-groups").contains(document.activeElement);   // the buttons are made anew: the keyboard stays with them
    const button = title => `<button type="button" data-section="${esc(title)}" aria-pressed="${title === chosen.section}">${esc(title)}</button>`;
    const [own, more] = [false, true].map(folded => [...sections].filter(([, part]) => Boolean(part[0].more) === folded).map(([title]) => title));
    const choice = title => `<option value="${esc(title)}"${title === chosen.section ? " selected" : ""}>${esc(title)}</option>`;
    $("lb-groups").innerHTML = `<div class="segments">${own.map(button).join("")}</div>` +
      (more.length ? `<select id="lb-more-groups" aria-label="More groups of statistics"><option value="">More groups (${more.length})</option>${more.map(choice).join("")}</select>` : "");
    if (inUse) ($("lb-groups").querySelector('[aria-pressed="true"]') ?? $("lb-more-groups"))?.focus();
    $("lb-sort").innerHTML = [...sections].map(([title, part]) => `<optgroup label="${esc(title)}">` +
      part.map(s => `<option value="${esc(s.stat)}">${esc(s.label)}</option>`).join("") + "</optgroup>").join("");
    $("lb-season").innerHTML = `<option value="0">All seasons</option>` + seasons.map(s => `<option value="${s}">${s}</option>`).join("");
    $("lb-kind").value = chosen.kind; $("lb-sort").value = chosen.sort; $("lb-season").value = chosen.season;
    $("lb-pale").hidden = $("lb-qualified-field").hidden = source.everyone(chosen.kind);
  }

  function showTable(columns, rows, limit) {
    const { kind, season, sort, worst } = chosen, facts = source.facts(kind), players = Map.groupBy(rows, r => r.line);
    const sorted = columns.find(s => s.stat === sort), total = rows[0]?.total ?? 0;
    const direction = worst !== (sorted.direction === "lower") ? "ascending" : "descending";
    const head = ["#", source.everyone(kind) ? "Team" : "Player"].map((title, k) => `<th class="${k ? "lb-name" : "num lb-place"}">${title}</th>`).join("") +
      (season ? "" : `<th class="num">Season</th>`) + facts.map(([title, number]) => `<th${number ? ' class="num"' : ""}>${title}</th>`).join("") +
      columns.map(s => `<th class="num"${s.stat === sort ? ` aria-sort="${direction}"` : ""}><button type="button" data-stat="${esc(s.stat)}"${s.direction === "lower" ? ' title="Lower is better"' : ""}>` +
        `${esc(s.label)}${s.stat === sort ? (direction === "ascending" ? " ▲" : " ▼") : ""}</button></th>`).join("");
    const body = [...players.values()].map(values => {
      const byStat = new Map(values.map(r => [r.stat, r])), row = byStat.get(sort);
      return `<tr><td class="num lb-place">${row.place}</td><th scope="row" class="lb-name">${source.link(row, kind)}${row.qualified ? "" : ` <small title="Below the qualifying minimum">†</small>`}</th>` +
        (season ? "" : `<td class="num">${row.season}</td>`) + facts.map(([, number, show]) => `<td${number ? ' class="num"' : ""}>${show(row)}</td>`).join("") +
        columns.map(s => leaderCell(byStat.get(s.stat), s, s.stat === sort)).join("") + "</tr>";
    });
    const cut = players.size < total;
    const group = `${kind}|${chosen.section}`, before = $("lb-body").querySelector(".table-wrap");
    const [left, top] = before?.dataset.group === group ? [before.scrollLeft, keepTop ? before.scrollTop : 0] : [0, 0];
    $("lb-body").innerHTML = `<div class="table-wrap lb-wrap" data-group="${esc(group)}" tabindex="0" role="region" aria-label="Leaderboard"><table class="data lb-table"><thead><tr>${head}</tr></thead><tbody>${body.join("")}</tbody></table></div>` +
      (cut && !chosen.limit ? `<button type="button" class="ghost" id="lb-more">Show ${Math.min(MOST_LEADERS, total - limit).toLocaleString()} more</button>` : "");
    const wrap = $("lb-body").querySelector(".table-wrap");
    wrap.scrollLeft = left; wrap.scrollTop = top;
    if (keepTop) ($("lb-more") ?? wrap).focus({ preventScroll: true });
    keepTop = false;
    // the column it is sorted by is brought beside the names when it is out of view
    const names = wrap.querySelector("thead .lb-name").getBoundingClientRect(), column = wrap.querySelector("thead [aria-sort]").getBoundingClientRect();
    if (column.left < names.right || column.right > wrap.getBoundingClientRect().right) wrap.scrollLeft += column.left - names.right;
    const order = direction === "ascending" ? "lowest first" : "highest first", better = sorted.direction === "lower" ? " (lower is better)" : "";
    const who = `${total.toLocaleString()} ${season ? source.noun(kind, total !== 1) : `${source.noun(kind)} season${total === 1 ? "" : "s"}`}`;
    const tied = cut && !worst ? Math.max(0, rows.at(-1).place + rows.at(-1).level - 1 - players.size) : 0;
    $("lb-status").textContent = `${missing}${sorted.label}, ${order}${better} · ${cut ? `first ${players.size.toLocaleString()} of ` : ""}${who} with a value` +
      (tied ? ` · ${tied.toLocaleString()} more tied with the last` : "") + " · colors rank within each season";
  }

  /** One value, tinted by its percentile; the column it is sorted by also writes the percentile. */
  function leaderCell(row, stat, sorted) {
    if (!row) return `<td class="num">—</td>`;
    const value = esc(source.write(row, stat));
    if (row.percentile === null) return `<td class="num">${value}</td>`;
    return `<td class="num cell${row.qualified ? "" : " faded"}" style="--cell:${percentileColor(row.percentile, stat.direction === "neutral")}" title="${esc(stat.label)}: ${ordinal(row.percentile)} percentile">${value}${sorted ? ` <small>${row.percentile}</small>` : ""}</td>`;
  }

  $("lb-controls").addEventListener("change", e => {
    const { id, value } = e.target;
    chosen.shown = MOST_LEADERS;
    if (id === "lb-kind") Object.assign(chosen, { kind: value, section: null, sort: null });
    if (id === "lb-season") chosen.wantedSeason = Number(value);
    if (id === "lb-limit") chosen.limit = Number(value);
    if (id === "lb-qualified") chosen.qualified = e.target.checked;
    if (id === "lb-sort") Object.assign(chosen, { section: e.target.selectedOptions[0].parentElement.label, sort: value, worst: false });
    draw();
  });
  const openGroup = section => { Object.assign(chosen, { section, sort: null, shown: MOST_LEADERS }); draw(); };
  $("lb-groups").addEventListener("click", e => { const button = e.target.closest("[data-section]"); if (button) openGroup(button.dataset.section); });
  $("lb-groups").addEventListener("change", e => { if (e.target.value) openGroup(e.target.value); });
  $("lb-body").addEventListener("click", async e => {
    if (e.target.id === "lb-more") { chosen.shown += MOST_LEADERS; keepTop = true; draw(); return; }
    const button = e.target.closest("button[data-stat]");
    if (!button) return;
    const { stat } = button.dataset;
    Object.assign(chosen, { worst: stat === chosen.sort && !chosen.worst, sort: stat, shown: MOST_LEADERS });
    await draw();
    $("lb-body").querySelector(`button[data-stat="${CSS.escape(stat)}"]`)?.focus({ preventScroll: true });
  });
  draw();
}
