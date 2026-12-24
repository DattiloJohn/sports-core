/* What the “Stat stability” page does. DATA holds the computed numbers; SPORT, just above this file on the
   finished page, holds what differs between sports (the project's stat_stability_settings.js). */

// ================================================================ small helpers
const $ = id => document.getElementById(id);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** A new element, such as el("b", { className: "x" }, "text"). */
function el(tag, properties = {}, ...inside) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...inside);
  return node;
}
const count = n => Math.round(n).toLocaleString("en-US");
const two = value => value == null ? "–" : value.toFixed(2).replace("-", "−");
const scaled = size => size * (parseFloat(css("--text-scale")) || 1);
const font = (name, size) => ({ family: css(name), size: scaled(size) });

// ================================================================ the numbers
const METHODS = { alpha: "Cronbach's alpha", split_half: "split-half" };
const LEVELS = [[0.5, "half signal"], [0.7, "mostly signal"]];
const MOST_LINES = 7;                         // more lines than this cannot be told apart
const EXTRA_COLORS = [2, 4, 5, 6, 7];         // the two main stats take colors 1 and 3
const state = { entity: SPORT.entities[0].id, unit: "", first: "", second: "", extra: [], colors: {}, method: "alpha", xmax: null,
  target: "same", table: "next", sort: { column: "target", down: true } };

const entity = () => SPORT.entities.find(e => e.id === state.entity);
const allStats = () => Object.keys(DATA.curves[state.entity]);
const label = stat => DATA.stats[stat].label;
const unitOf = stat => DATA.stats[stat].unit;
const unitName = unit => SPORT.units[unit].toLowerCase();
const units = () => Object.keys(SPORT.units).filter(u => allStats().some(s => unitOf(s) === u));
const listed = () => allStats().filter(s => !state.unit || unitOf(s) === state.unit);
const lines = () => [state.first, state.second, ...state.extra];
const lineColor = stat => stat === state.first ? 1 : stat === state.second ? 3 : state.colors[stat];
/** Whether the data also holds every number with league-wide trends taken out. */
const HAS_TRENDS = Object.values(DATA.season_pairs).some(pairs => "r_within" in pairs);
const settingOf = setting => DATA[setting][state.entity] ?? DATA[setting];

/** The sample size where a stat first reaches a level, or null when it never does. */
const reaches = (stat, level, within = "") => DATA.points[state.entity][stat][`${state.method}${within}_${level}`] ?? null;
const largestSample = stat => Math.max(...DATA.curves[state.entity][stat].n);
/** A stat's reliability curve as {x: sample size, y: reliability}. */
function curve(stat, within = "") {
  const numbers = DATA.curves[state.entity][stat];
  return numbers.n.map((x, i) => ({ x, y: numbers[state.method + within]?.[i] })).filter(point => point.y != null);
}
/** The curve's height at sample size x, between two points if need be; null outside the curve. */
function heightAt(points, x) {
  const next = points.findIndex(point => point.x >= x);
  if (next < 0) return null;
  const b = points[next], a = points[next - 1];
  if (b.x === x) return b.y;
  return a ? a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y) : null;
}
/** How a full season of one stat goes with `target` the season after ("same": the stat itself); null when too few players. */
function nextSeason(stat, target = state.target) {
  const pairs = DATA.season_pairs[state.entity], i = pairs.stats.indexOf(stat), j = pairs.stats.indexOf(target === "same" ? stat : target);
  if (i < 0 || j < 0 || pairs.r[i][j] == null) return null;
  return Object.fromEntries(Object.keys(pairs).filter(k => k !== "stats").map(k => [k, pairs[k][i][j]]));
}
const nextGames = stat => DATA.next_games[state.entity][stat] ?? [];
const targetName = (target = state.target) => label(target) + (SPORT.allowed?.[state.entity]?.includes(target) ? " allowed" : "");

// ================================================================ the plain answer
/** How well a correlation of this size predicts: a stat must go up with itself, but another may just as well go the other way. */
const strengthOf = (r, itself) => itself ? Math.max(0, r) : Math.abs(r);
/** The range of strengths a correlation's 95% interval allows. */
function strengthRange({ ci_low: low, ci_high: high }, itself) {
  if (itself) return [Math.max(0, low), Math.max(0, high)];
  const ends = [Math.abs(low), Math.abs(high)];
  return low <= 0 && high >= 0 ? [0, Math.max(...ends)] : [Math.min(...ends), Math.max(...ends)];
}
/** What two correlations say about next season, given their 95% intervals; `target` is null when each stat predicts itself. */
function seasonSentence(names, seasons, target) {
  const same = target === null, [a, b] = seasons.map(result => strengthRange(result, same)), shown = [a, b].map(([low]) => low > 0);
  if (!shown[0] && !shown[1]) return same ? "Neither clearly repeats the next season." : `Neither shows a clear link to next season's ${target}.`;
  const winner = a[0] > b[1] ? names[0] : b[0] > a[1] ? names[1] : null;
  if (winner) return same ? `${winner} is more likely to repeat the next season.` : `${winner} is the better guide to next season's ${target}.`;
  if (shown[0] !== shown[1]) {
    const only = names[shown.indexOf(true)];
    return same ? `Only ${only} clearly repeats the next season.` : `Only ${only} shows a clear link to next season's ${target}.`;
  }
  return same ? "There is no clear difference in how well they repeat the next season." : `There is no clear difference in how well they predict next season's ${target}.`;
}
/** Two sentences: which stat settles sooner, and which says more about next season. */
function verdict({ names, unitNames, points, farthest, seasons, target }) {
  const [a, b] = names, [pa, pb] = points, sentences = [];
  if (pa == null && pb == null) sentences.push(`Neither ${a} nor ${b} reaches half signal in the samples we have.`);
  else if (pa == null || pb == null) {
    const [fast, slow] = pa == null ? [1, 0] : [0, 1];
    sentences.push(`${names[fast]} reaches half signal after ${count(points[fast])} ${unitNames[fast]}; ${names[slow]} does not within ${count(farthest[slow])} ${unitNames[slow]}.`);
  } else if (unitNames[0] !== unitNames[1]) {
    sentences.push(`${a} reaches half signal after ${count(pa)} ${unitNames[0]}, and ${b} after ${count(pb)} ${unitNames[1]}.`);
  } else {
    const [fast, slow] = pa <= pb ? [0, 1] : [1, 0], ratio = points[slow] / points[fast];
    sentences.push(ratio < 1.2 ? `${a} and ${b} settle at about the same speed.`
      : `${names[fast]} settles about ${ratio < 10 ? Number(ratio.toFixed(1)) : Math.round(ratio)} times faster than ${names[slow]}.`);
  }
  sentences.push(seasons[0] && seasons[1] ? seasonSentence(names, seasons, target) : "There are too few pairs of seasons to compare the two on next season.");
  return sentences.join(" ");
}
function showVerdict() {
  const both = [state.first, state.second];
  $("verdict").textContent = verdict({
    names: both.map(label), unitNames: both.map(s => unitName(unitOf(s))), points: both.map(s => reaches(s, 0.5)), farthest: both.map(largestSample),
    seasons: both.map(s => nextSeason(s)), target: state.target === "same" ? null : targetName(),
  });
}

// ================================================================ choosing
/** Fills a menu with stats, under headings. */
function fillStats(select, stats, chosen, ...before) {
  const groups = Map.groupBy(stats, SPORT.sectionOf ? s => SPORT.sectionOf(state.entity, s) : s => SPORT.units[unitOf(s)]);
  const order = SPORT.sections ?? Object.values(SPORT.units), place = title => (order.indexOf(title) + 1) || order.length + 1;   // a section not in the list comes last
  const inOrder = [...groups].sort(([a], [b]) => place(a) - place(b));
  select.replaceChildren(...before, ...inOrder.map(([title, part]) => {
    const group = el("optgroup", { label: title });
    group.append(...part.map(s => el("option", { value: s }, label(s))));
    return group;
  }));
  select.value = chosen;
}
/** Two stats worth comparing for the kind of player and sample chosen. */
function pickDefaults() {
  const wanted = SPORT.defaults[state.entity]?.[state.unit || units()[0]] ?? [];
  [state.first, state.second] = [...new Set([...wanted, ...listed(), ...allStats()])].filter(s => allStats().includes(s));
  state.extra = []; state.xmax = null;
}
/** Puts a stat in the first or second place; one already in the other place changes places with it. */
function choose(place, stat) {
  const other = place === "first" ? "second" : "first";
  if (state[other] === stat) state[other] = state[place];
  state[place] = stat;
  state.extra = state.extra.filter(s => s !== stat); state.xmax = null;
  draw();
}
const howMany = (name, stats) => `${name} (${stats.length} stat${stats.length === 1 ? "" : "s"})`;
function showControls() {
  for (const [box, chosen] of [["seg-entity", state.entity], ["seg-method", state.method], ["seg-table", state.table]])
    for (const button of $(box).children) button.setAttribute("aria-pressed", button.dataset.v === chosen);
  $("sel-unit").replaceChildren(el("option", { value: "" }, howMany("Anything", allStats())), ...units().map(u =>
    el("option", { value: u }, howMany(SPORT.units[u], allStats().filter(s => unitOf(s) === u)))));
  $("sel-unit").value = state.unit;
  if (state.target !== "same" && !allStats().includes(state.target)) state.target = "same";
  fillStats($("sel-target"), allStats(), state.target, el("option", { value: "same" }, "same stat"));
  for (const place of ["first", "second"]) {
    const stat = state[place], point = reaches(stat, 0.5), name = unitName(unitOf(stat));
    fillStats($(`sel-${place}`), [...new Set([...listed(), state.first, state.second])], stat);
    $(`big-${place}`).replaceChildren(...(point == null ? [el("b", {}, "Not yet"), ` half signal within ${count(largestSample(stat))} ${name}`]
      : [el("b", {}, count(point)), ` ${name} to half signal`]));
    $(`defn-${place}`).textContent = DATA.stats[stat].definition;
  }
}

// ================================================================ the chart
let chart;
const guideLines = {
  id: "guideLines",
  beforeDatasetsDraw({ ctx, chartArea: area, scales }) {
    ctx.save();
    ctx.strokeStyle = css("--ink-2"); ctx.setLineDash([5, 4]);
    for (const [level] of LEVELS) {
      const y = scales.y.getPixelForValue(level);
      ctx.beginPath(); ctx.moveTo(area.left, y); ctx.lineTo(area.right, y); ctx.stroke();
    }
    ctx.restore();
  },
  afterDatasetsDraw({ ctx, chartArea: area, scales }) {   // a dot where each line reaches a level, and the levels' names over the lines
    ctx.save(); ctx.strokeStyle = css("--surface");
    ctx.font = `${scaled(12)}px ${css("--body")}`; ctx.textAlign = "right"; ctx.textBaseline = "top";
    for (const [level, name] of LEVELS) {
      const place = [`${level} ${name}`, area.right - 4, scales.y.getPixelForValue(level) + 4];
      ctx.lineWidth = 5; ctx.fillStyle = css("--ink-2");
      ctx.strokeText(...place); ctx.fillText(...place);
    }
    ctx.lineWidth = 2;
    for (const stat of lines()) for (const [level] of LEVELS) {
      const x = reaches(stat, level), y = x != null && x <= scales.x.max ? heightAt(curve(stat), x) : null;
      if (y == null) continue;
      ctx.beginPath(); ctx.arc(scales.x.getPixelForValue(x), scales.y.getPixelForValue(y), 5, 0, Math.PI * 2);
      ctx.fillStyle = css(`--s${lineColor(stat)}`); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  },
};
/** A line that follows the mouse, with every stat's value there. */
const readout = {
  id: "readout",
  afterEvent(drawn, args) {
    const { x, y, type } = args.event, area = drawn.chartArea, tip = $("tip-rel");
    const inside = type !== "mouseout" && x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
    drawn.$x = inside ? x : null;
    args.changed = true;
    tip.hidden = !inside;
    if (!inside) return;
    const sample = drawn.scales.x.getValueForPixel(x);
    const values = lines().map(stat => [stat, heightAt(curve(stat), sample)]).filter(([, value]) => value != null).sort((a, b) => b[1] - a[1]);
    tip.replaceChildren(el("div", {}, `After ${count(sample)}`), ...values.map(([stat, value]) => {
      const key = el("i", { className: "key" }); key.style.background = css(`--s${lineColor(stat)}`);
      const without = HAS_TRENDS ? ` (${two(heightAt(curve(stat, "_within"), sample))} without trends)` : "";
      return el("div", {}, el("span", {}, key, label(stat)), el("b", {}, two(value) + without));
    }));
    const box = drawn.canvas.parentElement.getBoundingClientRect();
    tip.style.left = `${Math.max(0, x + 14 + tip.offsetWidth > box.width ? x - tip.offsetWidth - 14 : x + 14)}px`;
    tip.style.top = `${Math.max(0, Math.min(y - 10, box.height - tip.offsetHeight))}px`;
  },
  afterDraw({ ctx, chartArea: area, $x }) {
    if ($x == null) return;
    ctx.save(); ctx.strokeStyle = css("--muted"); ctx.beginPath(); ctx.moveTo($x, area.top); ctx.lineTo($x, area.bottom); ctx.stroke(); ctx.restore();
  },
};
function showChart() {
  const counted = [...new Set(lines().map(s => SPORT.units[unitOf(s)]))], farthest = Math.max(...lines().map(largestSample));
  state.xmax = Math.min(state.xmax ?? farthest, farthest);
  Object.assign($("rng-x"), { min: Math.min(farthest, Math.max(5, Math.round(farthest / 40))), max: farthest, step: Math.max(1, Math.round(farthest / 200)) });
  $("rng-x").value = Math.min(state.xmax, farthest);
  if (document.activeElement !== $("num-x")) $("num-x").value = Math.round(state.xmax);
  $("rng-x-val").textContent = `${counted.length > 1 ? "of each stat's own count" : counted[0].toLowerCase()} · the data reaches ${count(farthest)}`;
  $("rel-note").textContent = `0 is all noise, 1 is all signal. Dots mark where a line reaches 0.5 and 0.7.${counted.length > 1 ? " Each stat is counted in its own unit." : ""}` +
    (HAS_TRENDS ? " Dashed lines leave out trends the whole league shares." : "");

  $("onchart").replaceChildren(...lines().map(stat => {
    const key = el("i", { className: "key" }); key.style.background = css(`--s${lineColor(stat)}`);
    const chip = el("span", { className: "chip" }, key, label(stat));
    if (state.extra.includes(stat)) chip.append(el("button", { type: "button", ariaLabel: `Take ${label(stat)} off the chart`,
      onclick: () => { state.extra = state.extra.filter(s => s !== stat); state.xmax = null; draw(); } }, "×"));
    return chip;
  }));
  if (lines().length < MOST_LINES) {
    const more = el("select", { ariaLabel: "Add another stat to the chart",
      onchange: () => {
        state.colors[more.value] = EXTRA_COLORS.find(color => !state.extra.some(s => state.colors[s] === color));   // it keeps this color
        state.extra.push(more.value); state.xmax = null; draw();
      } });
    fillStats(more, listed().filter(s => !lines().includes(s)), "", el("option", { value: "" }, "+ Add another stat"));
    $("onchart").append(more.options.length > 1 ? more : el("span", { className: "hint" }, "Change “Show stats counted in” to add others."));
  }

  const drawn = lines().flatMap(stat => [["", []], ...(HAS_TRENDS ? [["_within", [5, 4]]] : [])].map(([within, borderDash]) =>
    ({ data: curve(stat, within), borderDash, borderColor: css(`--s${lineColor(stat)}`), borderWidth: within ? 1.5 : 2.5, pointRadius: 0 })));
  const lowest = Math.min(0, ...drawn.flatMap(line => line.data.filter(p => p.x <= state.xmax).map(p => p.y)));
  const ticks = { color: css("--muted"), font: font("--mono", 11) }, title = text => ({ display: true, text, color: css("--ink-2"), font: font("--body", 12) });
  chart?.destroy();
  chart = new Chart($("c-rel"), {
    type: "line", data: { datasets: drawn }, plugins: [guideLines, readout],
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: {
        x: { type: "linear", min: 0, max: state.xmax, grid: { display: false }, border: { color: css("--rule") }, ticks, title: title(counted.join(" / ")) },
        y: { min: Math.floor(lowest * 10) / 10, max: 1, grid: { color: css("--grid") }, border: { display: false }, ticks, title: title(`Reliability (${METHODS[state.method]})`) },
      },
    },
  });
}

// ================================================================ row by row
/** Three round sample sizes, early, middle and late, that both stats reach. */
function sampleSizes(farthest) {
  return [...new Set([0.15, 0.45, 0.85].map(share => {
    const size = farthest * share, step = size >= 100 ? 10 ** Math.floor(Math.log10(size)) / 2 : size >= 30 ? 5 : 1;
    return Math.max(1, Math.round(size / step) * step);
  }))].filter(size => size <= farthest);
}
/** One row: `values` holds {v, within, detail} for the first and the second stat, or null when there is none. */
function duel(what, values, itself = true, className = "") {
  const strength = values.map(value => value ? strengthOf(value.v, itself) : -1);
  const figure = i => el("span", { className: `figure${strength[i] > strength[1 - i] ? " wins" : ""}` }, two(values[i]?.v),
    ...(HAS_TRENDS ? [el("span", { className: "within" }, two(values[i]?.within))] : []));
  const bar = i => { const fill = el("i"); fill.style.width = `${Math.min(1, Math.max(0, strength[i])) * 100}%`; return el("span", { className: `bar ${i ? "right" : "left"}` }, fill); };
  const row = el("div", { className: `duel ${className}`, tabIndex: 0 }, figure(0), bar(0), el("span", { className: "what" }, what), bar(1), figure(1));
  row.dataset.defn = values.map((value, i) => `${label(i ? state.second : state.first)}: ${value ? value.detail : "too few seasons"}`).join("\n");
  return row;
}
const correlation = result => result && ({ v: result.r, within: result.r_within,
  detail: `${two(result.r)} (95% range ${two(result.ci_low)} to ${two(result.ci_high)}), ${count(result.players)} seasons compared` +
    (result.ci_low_within == null ? "" : `; without trends ${two(result.r_within)} (${two(result.ci_low_within)} to ${two(result.ci_high_within)})`) });
function showRows() {
  const both = [state.first, state.second], mixed = unitOf(both[0]) !== unitOf(both[1]);
  const farthest = Math.min(...both.map(stat => curve(stat).at(-1)?.x ?? 0));
  const { horizon, windows } = settingOf("next_games_settings"), games = SPORT.games?.[state.entity] ?? "games";
  const few = [...new Set([windows[Math.min(1, windows.length - 1)], windows[Math.ceil((windows.length - 1) / 2)], windows.at(-1)])];
  $("rows").replaceChildren(
    ...sampleSizes(farthest).map(size => duel(`Reliability at ${count(size)}`, both.map(stat => {
      const v = heightAt(curve(stat), size);
      return v == null ? null : { v, within: heightAt(curve(stat, "_within"), size), detail: `${two(v)} after ${count(size)} ${unitName(unitOf(stat))}` };
    }), true, mixed ? "apart" : "")),
    ...few.map(window => duel(`First ${window} ${games} → next\u00a0${horizon}`, both.map(stat => correlation(nextGames(stat).find(r => r.window === window))))),
    duel(state.target === "same" ? "Same stat next season" : `Next season's ${targetName()}`, both.map(stat => correlation(nextSeason(stat))), state.target === "same", "season"));
  $("rows-note").textContent = (mixed ? "Reliability rows count each stat in its own unit. " : "") + (HAS_TRENDS ? "Small figures leave out league-wide trends. " : "") +
    "Below the reliability rows, 1 is a perfect match and 0 is none. A minus sign means one goes up as the other goes down.";
  const best = allStats().map(stat => [stat, nextSeason(stat)]).filter(([stat, result]) => result && stat !== state.target)
    .sort((a, b) => strengthOf(b[1].r, state.target === "same") - strengthOf(a[1].r, state.target === "same")).slice(0, 3);
  $("best-title").textContent = state.target === "same" ? "The stats that repeat best from one season to the next" : `The best other guides to next season's ${targetName()}`;
  $("best").replaceChildren(...best.map(([stat, { r }]) => el("li", {}, `${label(stat)}: ${two(r)}`)));
}

// ================================================================ every stat
/** The columns of the table: [name, title, a stat's value there, how it is written, its value without trends]. */
function tableColumns() {
  const named = [["name", "Stat", label], ["unit", "Counted in", s => SPORT.units[unitOf(s)]]];
  if (state.table === "points") return [...named,
    ...LEVELS.map(([level, name]) => [`p${level}`, `${name[0].toUpperCase()}${name.slice(1)} at`, s => reaches(s, level), v => v == null ? "never" : count(v), s => reaches(s, level, "_within")]),
    ["most", "Largest sample", s => curve(s).at(-1)?.x ?? null, v => v == null ? "–" : count(v)],
    ["held", "Seasons that long", s => { const { n, players } = DATA.curves[state.entity][s]; return players[n.indexOf(curve(s).at(-1)?.x)] ?? null; }, v => v == null ? "–" : count(v)],
    ["there", "Reliability there", s => curve(s).at(-1)?.y ?? null, two, s => curve(s, "_within").at(-1)?.y ?? null]];
  const same = ["target", "Same stat next season", s => nextSeason(s, "same")?.r ?? null, two, s => nextSeason(s, "same")?.r_within ?? null];
  return [...named,
    ...(state.target === "same" ? [same] : [["target", `Next season's ${targetName()}`, s => nextSeason(s)?.r ?? null, two, s => nextSeason(s)?.r_within ?? null], ["same", ...same.slice(1)]]),
    ...settingOf("next_games_settings").windows.map(w => [`w${w}`, `First ${w}`, s => nextGames(s).find(r => r.window === w)?.r ?? null, two, s => nextGames(s).find(r => r.window === w)?.r_within ?? null]),
    ["players", "Seasons compared", s => nextSeason(s)?.players ?? null, v => v == null ? "–" : count(v)]];
}
function showTable() {
  const focused = document.activeElement?.dataset.focus;   // the table is made anew: the button in use is found again below
  const columns = tableColumns(), next = state.table === "next";
  if (!columns.some(([name]) => name === state.sort.column)) state.sort = next ? { column: "target", down: true } : { column: "p0.5", down: false };
  const { column, down } = state.sort, [, , valueOf] = columns.find(([name]) => name === column);
  const size = value => column === "target" && state.target !== "same" ? Math.abs(value) : value;   // another stat may go the other way
  const order = (a, b) => typeof a === "string" ? a.localeCompare(b) : a - b;
  const rows = listed().map(stat => [stat, valueOf(stat)]).sort(([, a], [, b]) =>
    a == null || b == null ? (a == null) - (b == null) : order(size(a), size(b)) * (down ? -1 : 1));   // no value: always last
  const head = columns.map(([name, title], k) => {
    const th = el("th", { className: k > 1 ? "num" : "" }, el("button", { type: "button",
      onclick: () => { state.sort = { column: name, down: column === name ? !down : next && k > 1 }; showTable(); } }, title + (column === name ? (down ? " ▼" : " ▲") : "")));
    th.firstChild.dataset.focus = `sort ${k}`;
    if (column === name) th.setAttribute("aria-sort", down ? "descending" : "ascending");
    return th;
  });
  $("tbl").tHead.replaceChildren(el("tr", {}, ...head, el("th", {}, "Compare as")));
  $("tbl").tBodies[0].replaceChildren(...rows.map(([stat]) => {
    const cells = columns.map(([, , value, write, without], k) => {
      const cell = el("td", { className: k > 1 ? "num" : "" }, write ? write(value(stat)) : value(stat));
      if (without && HAS_TRENDS) cell.append(el("span", { className: "within" }, write(without(stat))));
      return cell;
    });
    cells[0].dataset.defn = DATA.stats[stat].definition;
    const buttons = [["first", "1st"], ["second", "2nd"]].map(([place, text]) => {
      const button = el("button", { type: "button", className: "plotbtn", ariaLabel: `Compare ${label(stat)} as the ${place} stat`, onclick: () => choose(place, stat) }, text);
      button.setAttribute("aria-pressed", state[place] === stat);
      button.dataset.focus = `${place} ${stat}`;
      return button;
    });
    return el("tr", { className: lines().includes(stat) ? "on" : "" }, ...cells, el("td", {}, ...buttons));
  }));
  if (focused) [...$("tbl").querySelectorAll("button")].find(button => button.dataset.focus === focused)?.focus({ preventScroll: true });
  const { horizon, windows } = settingOf("next_games_settings"), games = SPORT.games?.[state.entity] ?? "games";
  $("table-note").textContent = (next ? `How closely each stat goes with what comes next, from −1 to 1. “First ${windows[1]}” is the first ${windows[1]} ${games} of a season against the same stat over the next ${horizon}, in seasons long enough for both.`
    : `The sample size where each stat becomes half and mostly signal (${METHODS[state.method]}).`) + " A dash means too few seasons to tell." + (HAS_TRENDS ? " Small figures leave out league-wide trends." : "");
}

// ================================================================ the definition bubble
const bubble = el("div", { id: "defn", role: "tooltip", hidden: true });
document.body.append(bubble);
function showBubble(event) {
  const target = event.target.closest?.("[data-defn]");
  bubble.hidden = !target?.dataset.defn;
  if (bubble.hidden) return;
  bubble.textContent = target.dataset.defn;
  const box = target.getBoundingClientRect(), below = box.bottom + 8;
  bubble.style.left = `${Math.max(8, Math.min(box.left, innerWidth - bubble.offsetWidth - 8))}px`;
  bubble.style.top = `${below + bubble.offsetHeight > innerHeight - 8 ? Math.max(8, box.top - bubble.offsetHeight - 8) : below}px`;
}
for (const type of ["pointerover", "focusin"]) document.addEventListener(type, showBubble);
document.addEventListener("focusout", () => { bubble.hidden = true; });
document.documentElement.addEventListener("pointerleave", () => { bubble.hidden = true; });
addEventListener("scroll", () => { bubble.hidden = true; }, { passive: true });

// ================================================================ starting
function draw() { showControls(); showVerdict(); showChart(); showRows(); showTable(); }
function start() {
  const seasons = DATA.seasons;
  $("reading").replaceChildren(...[
    "Reliability runs from 0 (all noise) to 1 (all signal: real differences between players or teams). At 0.5 a number is half signal, the usual “stabilization point”; 0.7 is a stricter bar. Each point uses only the seasons with at least that many events, so a line ends where too few are left. Cronbach's alpha looks at a player's first events of a season; split-half compares the odd events with the even ones (with the Spearman-Brown correction).",
    "“Next season” compares a full season of a stat with the season after. Choose any stat to predict: “same stat” asks how well each one repeats. The sentence at the top names a better guide only when the two 95% ranges do not overlap. Which stat settles sooner is read from the lines, without a range.",
    ...SPORT.reading].map(text => el("p", {}, text)));
  $("foot").textContent = `${SPORT.name}, seasons ${seasons[0]}–${seasons.at(-1)} · Last refreshed ${DATA.refreshed}`;
  $("seg-entity").append(...SPORT.entities.map(e => { const button = el("button", { type: "button" }, e.label); button.dataset.v = e.id; return button; }));
  const press = (box, act) => $(box).addEventListener("click", e => { const button = e.target.closest("button"); if (button) act(button.dataset.v); });
  press("seg-entity", value => { state.entity = value; state.unit = units()[0]; pickDefaults(); draw(); });
  press("seg-method", value => { state.method = value; draw(); });
  press("seg-table", value => { state.table = value; showControls(); showTable(); });
  $("sel-unit").addEventListener("change", e => { state.unit = e.target.value; draw(); });   // the two stats stay, so differently counted ones can be compared
  $("sel-first").addEventListener("change", e => choose("first", e.target.value));
  $("sel-second").addEventListener("change", e => choose("second", e.target.value));
  $("sel-target").addEventListener("change", e => { state.target = e.target.value; if (state.table === "next") state.sort = { column: "target", down: true }; showVerdict(); showRows(); showTable(); });
  $("btn-more").addEventListener("click", () => {
    const open = $("more").hidden;
    $("more").hidden = !open;
    $("btn-more").setAttribute("aria-expanded", open);
    $("btn-more").textContent = `${open ? "▾" : "▸"} More choices`;
  });
  const showUpTo = e => { const wanted = Number(e.target.value); if (wanted >= 1) { state.xmax = wanted; showChart(); } };
  $("rng-x").addEventListener("input", showUpTo);
  $("num-x").addEventListener("input", showUpTo);
  $("num-x").addEventListener("change", () => { $("num-x").value = Math.round(state.xmax); });
  state.unit = units()[0];
  pickDefaults(); draw();
  // the chart is a picture: it is drawn again when the theme, the text size or a font changes
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", showChart);
  new MutationObserver(showChart).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.fonts.ready.then(showChart);
  document.fonts.addEventListener("loadingdone", showChart);
}
start();
