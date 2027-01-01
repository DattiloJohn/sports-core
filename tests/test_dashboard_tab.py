"""The Dashboard tab and the titles and axes a viewer writes: their rules, run by node on a stand-in page."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from typing import Any

import pytest

from sports_core.dashboard_page import PAGE_FOLDER, PageLook, page_template
from sports_core.dashboard_server import SAVED_LISTS

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="node is not installed")


def shared(name: str) -> str:
    return (PAGE_FOLDER / "scripts" / name).read_text(encoding="utf-8")


def part(name: str, start: str, end: str) -> str:
    """The text of a script from ``start`` up to ``end``."""
    text = shared(name)
    return text[text.index(start) : text.index(end, text.index(start))]


COMMON = "\n".join(
    [
        "const pageSettings = { fontOptions: [['', ''], ['lato', 'Lato']], useFont: id => id }; let colorsUsed = 1;",
        shared("03_statistics.js"),
        shared("04_number_and_date_formats.js"),
        shared("05_chart_menu.js"),
        part("10_basic_charts.js", "function bucketOf", "function categoryLabels"),
        shared("10a_style_boxes.js"),
    ]
)
CHART_STYLE = part("11a_titles_and_axes.js", "const CHART_STYLE =", "/** What a chart's words")
CONTENTS = COMMON + CHART_STYLE + shared("31a_dashboard_contents.js")
LOOKS = (
    COMMON
    + part("06_viewer_choices.js", "const OPT_DEFAULTS", "const FACETABLE")
    + """
const token = name => name, alpha = color => `faded ${color}`, seriesColor = () => "strong", esc = String;
const page = {}, $ = id => (page[id] ??= { addEventListener() {} });
const columnInfo = name => ({ name, role: name === "day" ? "date" : "numeric" });
let state = {}, surface = {};
"""
    + shared("11a_titles_and_axes.js")
)


def answers(script: str) -> Any:
    """What the script prints, read as JSON."""
    run = subprocess.run(
        [str(NODE), "--input-type=module", "-"],
        input=script, capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


def drawn(look: str, chart: str = "bar", scales: str = "") -> Any:
    """A chart with ``look`` written over it: its title, note, scales, colors and the labels on it."""
    return answers(f"""{LOOKS}
const spec = {{ table: "t", chart: "{chart}", fields: {{ x: "day", y: "runs", agg: "mean", group: [] }}, opts: {{}} }};
state = {{ ...spec, opts: withLook(spec, {look}) }};
const scale = (type, text) => ({{ type, title: {{ display: true, text }}, grid: {{}}, ticks: {{}} }});
const options = {{ scales: {{ x: scale("category", "day"), y: scale("linear", "Mean of runs") }}, plugins: {{}} }};
{scales}
const data = {{ datasets: [{{ type: "bar", backgroundColor: "strong", data: [1, 5, null] }}] }};
surface.chart = {{ options, data, config: {{ type: "bar" }}, update() {{}},
  scales: {{ x: {{ min: 0, max: 5 }}, y: {{ min: 0, max: 5 }} }} }};
lookInUse = lookOf(state);
const out = {{ title: "Mean of runs by day", note: "n = 3", legend: [1, 2] }};
applyLook(out);
const {{ x, y }} = options.scales;
console.log(JSON.stringify({{ out, x, y, tick: y.ticks.callback?.(1234.5), set: data.datasets[0],
  lines: options.plugins.refLines?.lines ?? [] }}));""")


def test_titles_and_axes_take_the_place_of_the_charts_own() -> None:
    found = drawn(
        '{ title: "Mine", xTitle: "Date", yTitle: "Runs", yMin: "2", yMax: "4", format: "whole" }'
    )
    assert found["out"]["title"] == "Mine"
    assert (found["x"]["title"]["text"], found["y"]["title"]["text"]) == ("Date", "Runs")
    assert (found["y"]["min"], found["y"]["max"]) == (2, 4)
    assert found["tick"] == "1,235"
    assert "Y axis set by hand from 2 to 4" in found["out"]["note"]
    assert "not proportional" in found["out"]["note"]  # bars that do not start at zero
    # what the boxes show where nothing is written
    assert found["out"]["auto"]["title"] == "Mean of runs by day"
    assert found["out"]["auto"]["axes"]["y"]["title"] == "Mean of runs"


def test_the_y_axis_of_bars_that_lie_down_is_still_the_values() -> None:
    lying = """options.indexAxis = "y"; [options.scales.x, options.scales.y] = [options.scales.y, options.scales.x];"""
    found = drawn('{ yTitle: "Runs", yMin: "1" }', scales=lying)
    assert found["x"]["title"]["text"] == "Runs"
    assert found["x"]["min"] == 1
    assert "min" not in found["y"]


@pytest.mark.parametrize(
    ("look", "scales", "said"),
    [
        ('{ yMin: "4", yMax: "2" }', "", "range not used"),
        ('{ yMin: "0" }', 'options.scales.y.type = "logarithmic";', "cannot reach 0"),
    ],
)
def test_a_range_that_cannot_be_drawn_is_not_used_and_said(
    look: str, scales: str, said: str
) -> None:
    found = drawn(look, scales=scales)
    assert said in found["out"]["note"]
    assert "min" not in found["y"] and "max" not in found["y"]


def test_a_target_draws_a_line_colors_the_bars_and_stays_in_view() -> None:
    found = drawn('{ target: "8", targetLabel: "Goal", highlight: "above", labels: true }')
    assert [(line["axis"], line["value"], line["label"]) for line in found["lines"]] == [
        ("y", 8, "Goal 8")
    ]
    assert found["y"]["suggestedMax"] == 8
    assert found["set"]["backgroundColor"] == ["faded --muted"] * 3
    assert found["set"]["markLabels"] == ["1", "5", ""]


def test_a_title_is_not_used_for_other_columns_and_comes_back_with_its_own() -> None:
    found = answers(f"""{LOOKS}
const spec = {{ table: "t", chart: "line", fields: {{ x: "day", y: "runs", agg: "mean", group: [] }}, opts: {{}} }};
spec.opts = withLook(spec, {{ title: "Runs per day" }});
const other = {{ ...spec, fields: {{ ...spec.fields, y: "hits" }} }};
const cleared = withLook(spec, {{ title: "" }});
console.log(JSON.stringify([lookOf(spec).title, lookOf(other).title ?? null,
  lookOf({{ ...other, fields: spec.fields }}).title, cleared.look,
  lookOf({{ ...spec, opts: {{ ...OPT_DEFAULTS, ...spec.opts }} }}).title]));""")
    assert found == ["Runs per day", None, "Runs per day", None, "Runs per day"]


def test_a_dashboard_from_a_file_keeps_only_what_the_page_could_have_made() -> None:
    found = answers(f"""{CONTENTS}
const good = {{ kind: "chart", w: 99, h: 0, spec: {{ table: "t", chart: "bar", fields: {{ x: "team" }} }} }};
const read = cleanDashboard({{ name: " Mine ", tiles: [good, {{ kind: "script" }}, {{ kind: "chart" }}, null,
  {{ kind: "text", text: 5 }}, {{ kind: "number", table: "t", agg: "toString" }}],
  filters: [{{ column: "team", role: "category", values: [1] }}, {{ column: "x", role: "odd" }}] }});
const refused = [null, {{}}, {{ name: "x" }}, {{ name: "", tiles: [] }}].map(raw => {{
  try {{ cleanDashboard(raw); return false; }} catch {{ return true; }} }});
console.log(JSON.stringify({{ read, refused, ids: new Set(read.tiles.map(t => t.id)).size,
  free: freeName("A", ["A", "A (2)"]) }}));""")
    assert found["read"]["name"] == "Mine"
    assert [(t["kind"], t["w"], t["h"]) for t in found["read"]["tiles"]] == [
        ("chart", 12, 2),
        ("text", 12, 1),
    ]
    assert found["read"]["filters"] == [{"column": "team", "role": "category", "values": ["1"]}]
    assert found["refused"] == [True] * 4
    assert (found["ids"], found["free"]) == (2, "A (3)")


def test_a_filter_reaches_only_the_tiles_whose_table_has_its_column() -> None:
    found = answers(f"""{CONTENTS}
const columns = [{{ name: "team", role: "category" }}, {{ name: "season", role: "category" }}];
const split = filtersFor(columns, [{{ column: "team", role: "category", values: ["A, B"] }},
  {{ column: "season", role: "numeric", min: 2024 }}, {{ column: "runs", role: "numeric", min: "", max: "" }}]);
console.log(JSON.stringify([split.used.map(f => f.column), split.unused.map(f => f.column)]));""")
    assert found == [["team"], ["season"]]  # the same name with another kind is another column


def test_a_click_chooses_only_a_value_the_column_has() -> None:
    found = answers(f"""{CONTENTS}
const day = Date.UTC(2026, 3, 1);
console.log(JSON.stringify([
  filterForLabel({{ name: "team", role: "category" }}, ["A, B", "C"], "A, B"),
  filterForLabel({{ name: "team", role: "category" }}, ["A", "C"], "Other (4)"),
  filterForLabel({{ name: "season", role: "numeric" }}, [2025, 2026], "2026"),
  filterForLabel({{ name: "day", role: "date" }}, [day], "2026-04-01")]));""")
    assert found == [
        {"column": "team", "role": "category", "values": ["A, B"]},
        None,
        {"column": "season", "role": "numeric", "min": 2026, "max": 2026},
        {"column": "day", "role": "date", "min": "2026-04-01", "max": "2026-04-01"},
    ]


def test_picked_values_may_hold_a_comma_and_typed_ones_are_split_at_it() -> None:
    source = part("07_controls_and_filters.js", "const filterValues", "function rowMask")
    found = answers(f"""{source}
console.log(JSON.stringify([{{ values: ["A, B"] }}, {{ values: "A, B" }}, {{}}].map(filterValues)));""")
    assert found == [["A, B"], ["A", "B"], []]


def test_a_number_is_its_last_step_compared_with_the_one_before() -> None:
    found = answers(f"""{CONTENTS}
const cols = {{ season: [2024, 2025, 2025, 2026, null], runs: [4, 1, 3, 6, 100] }};
const tile = {{ agg: "mean", column: "runs", by: "season", target: "5", better: "higher" }};
const last = numberOf(tile, cols, [0, 1, 2, 3, 4], "numeric");
const all = numberOf({{ ...tile, by: "" }}, cols, [0, 1, 2, 3], "numeric");
const rows = numberOf({{ ...tile, agg: "count" }}, cols, [0, 1, 2], "numeric");
console.log(JSON.stringify([last.value, last.step, last.before.value, all.value, rows.value,
  meetsTarget(6, tile), meetsTarget(6, {{ ...tile, better: "lower" }}), meetsTarget(6, {{ target: "" }})]));""")
    assert found == [6, "2026", 2, 3.5, 2, True, False, None]


def test_tiles_move_and_resize_within_the_grid() -> None:
    found = answers(f"""{CONTENTS}
const tiles = ["a", "b", "c"].map(id => ({{ id, w: 6, h: 5 }})), order = list => list.map(t => t.id).join("");
console.log(JSON.stringify([order(movedTile(tiles, "a", 1)), order(movedTile(tiles, "c", -4)),
  order(movedTile(tiles, "a", 9)), order(movedTile(tiles, "z", 0)), resizedTile(tiles[0], 40, -3)]));""")
    assert found == ["bac", "cab", "bca", "abc", {"id": "a", "w": 12, "h": 2}]


def test_the_page_and_the_server_keep_the_same_lists() -> None:
    lists = part("23_saved_queries.js", "const SHARED_LISTS", "...SETTINGS.shared_lists")
    assert {name for name in SAVED_LISTS if f'"{name}":' in lists} == SAVED_LISTS
    assert len(SAVED_LISTS) == 3


def test_every_button_of_the_dashboard_tab_does_something() -> None:
    source = shared("31c_dashboard_editing.js")
    made, missing = answers(f"""const source = {json.dumps(source)};
const between = (a, b) => source.slice(source.indexOf(a), source.indexOf(b));
const made = [...source.matchAll(/data-dash="(\\w+)"|button\\("(\\w+)"/g)].map(m => m[1] ?? m[2]);
const block = between("const DASH_ACTIONS", "/** The filter values chosen now");
console.log(JSON.stringify([made, made.filter(name => !new RegExp(`\\\\b${{name}}:`).test(block))]));""")
    assert "edit" in made
    assert missing == []
    page = page_template(PageLook(short_name="shop", title="Shop", theme="light", text_size=100))
    assert page.count('id="dashboard-panel"') == page.count('data-tab="dashboard"') == 1


def test_a_filter_keeps_its_name_and_menu_when_its_value_changes() -> None:
    found = answers(f"""{CONTENTS}
const own = [{{ column: "team", role: "category", label: "Team", one: true, values: ["A"] }}];
const chosen = withValues(own, [{{ column: "team", role: "category", values: ["B"] }}])[0];
console.log(JSON.stringify([chosen, withValues(own, [])[0], describeFilter(chosen), cleanFilters(own)[0]]));""")
    plain = {"column": "team", "role": "category", "label": "Team", "one": True}
    assert found == [plain | {"values": ["B"]}, plain, "Team = B", plain | {"values": ["A"]}]


def test_a_number_at_one_chosen_step_keeps_the_step_before() -> None:
    found = answers(f"""{CONTENTS}
const one = {{ column: "season", role: "numeric", min: 2025, max: 2025 }}, range = {{ ...one, min: 2024 }};
console.log(JSON.stringify([untilStep([one], "season")[0].min ?? null, untilStep([range], "season")[0].min,
  untilStep([one], "week")[0].min]));""")
    assert found == [None, 2024, 2025]


def test_a_tile_from_a_file_keeps_its_words_and_the_filters_it_leaves_out() -> None:
    found = answers(f"""{CONTENTS}
const spec = {{ table: "t", chart: "bar", fields: {{ x: "team" }} }};
const tiles = [{{ kind: "chart", spec, about: "All", ignores: ["team"] }}, {{ kind: "text", h: 1 }}];
const read = cleanDashboard({{ name: "A", about: "Why", tiles }});
console.log(JSON.stringify([read.about, read.tiles[0].about, read.tiles[0].ignores, read.tiles[1].h]));""")
    assert found == ["Why", "All", ["team"], 1]


def test_a_ready_made_dashboard_is_left_out_when_the_page_lacks_its_table() -> None:
    ready = part("31c_dashboard_editing.js", "function readyDashboard", "const DASH_ACTIONS")
    found = answers(f"""{CONTENTS}
const TABLES = new Map([["on.page", {{ columns: [] }}]]);
{ready}
const made = table => readyDashboard({{ name: "A", tiles: [{{ kind: "number", table, agg: "count" }}] }});
console.log(JSON.stringify([made("not.there"), made("on.page")?.ready]));""")
    assert found == [None, True]


def test_a_style_from_a_file_keeps_only_what_its_boxes_could_have_made() -> None:
    found = answers(f"""{CONTENTS}
const style = {{ good: "#00aa55", bad: "red; background: url(//x)", corner: 999,
  arrows: "slanted", shadow: "url(//x)", odd: 1, noTitle: "yes" }};
const spec = {{ table: "t", chart: "bar", fields: {{ x: "team" }} }};
const read = cleanDashboard({{ name: "A", style: {{ gap: 30, pageBg: "blue", color1: "#112233" }}, tiles: [
  {{ kind: "chart", spec, style, x: 40 }}, {{ kind: "image", src: "javascript:alert(1)" }},
  {{ kind: "image", src: "https://a.b/c.png" }}] }}), [chart, ...images] = read.tiles;
console.log(JSON.stringify([read.style, chart.style, chart.x, images.map(t => t.src)]));""")
    assert found == [
        {"gap": 30, "color1": "#112233"},
        {"corner": 60, "good": "#00aa55", "arrows": "slanted"},
        12,
        ["", "https://a.b/c.png"],
    ]


def test_a_tiles_own_style_goes_before_the_dashboards() -> None:
    found = answers(f"""{CONTENTS}
const page = {{ good: "#111111", bad: "#222222", noTitle: true, bg: "#ffffff" }};
const own = withStyle(withStyle({{}}, TILE_CONTROLS, "good", "#333333"), TILE_CONTROLS, "noTitle", false, page);
const tile = tileStyle({{ kind: "number", style: own }}, page), words = tileStyle({{ kind: "text" }}, page);
console.log(JSON.stringify([own, tile.good, tile.bad, tile.noTitle, words.bg ?? null,
  withStyle(own, TILE_CONTROLS, "good", "")]));""")
    assert found == [
        {"good": "#333333", "noTitle": False},
        "#333333",
        "#222222",
        False,
        None,  # words between the cards are not a card
        {"noTitle": False},
    ]


def test_words_stay_readable_on_a_chosen_background() -> None:
    found = answers(f"""{CONTENTS}
const on = (bg, own = {{}}) => tileStyle({{ kind: "number", style: {{ bg, ...own }} }}, {{}}).valueColor ?? null;
const light = c => parseInt(c.slice(1, 3), 16) > 128;
console.log(JSON.stringify([light(on("#ffffff")), light(on("#101010")),
  on("#ffffff", {{ valueColor: "#abcdef" }}), on("")]));""")
    assert found == [False, True, "#abcdef", None]


def test_a_number_is_written_with_the_viewers_arrows_and_words() -> None:
    source = part("31b_dashboard_tiles.js", "/** A number tile:", "/** A text's lines")
    found = answers(f"""{CONTENTS}
{part("11a_titles_and_axes.js", "const NUMBER_FORMATS", "/** The colors, lines and sizes")}
const esc = String;
{source}
const tile = {{ agg: "mean", format: "one", better: "lower", target: "", suffix: " runs" }};
const values = {{ value: 4, before: {{ value: 5, step: "2025" }}, steps: [1, 2, 3].map(value => ({{ value }})) }};
console.log(JSON.stringify([numberHtml(tile, values, {{ arrows: "slanted", versus: "against", trend: "bars" }}),
  numberHtml(tile, values, {{ noChange: true, trend: "none" }})]));""")
    assert (
        '<span class="dash-good" title="Better">↘ −1.0 runs</span> against 2025 (5.0 runs)'
        in found[0]
    )
    assert found[0].count("<rect") == 3
    assert found[1] == '<div class="dash-number"><b>4.0 runs</b></div>'


def test_a_charts_colors_stay_when_its_columns_change() -> None:
    found = answers(f"""{LOOKS}
const spec = {{ table: "t", chart: "line", fields: {{ x: "day", y: "runs", agg: "mean", group: [] }}, opts: {{}} }};
spec.opts = withLook(spec, {{ title: "Runs per day", color1: "#112233", color2: "red" }});
console.log(JSON.stringify(lookOf({{ ...spec, fields: {{ ...spec.fields, y: "hits" }} }})));""")
    assert found == {"color1": "#112233"}


def test_every_style_has_a_name_of_its_own() -> None:
    keys = answers(f"{CONTENTS}\nconsole.log(JSON.stringify(DASHBOARD_CONTROLS.map(c => c.key)));")
    assert len(keys) == len(set(keys))


def test_a_tile_is_offered_only_what_it_can_use() -> None:
    found = answers(f"""{CONTENTS}
const keys = tile => styledParts(tile).flatMap(([, controls]) => controls.map(c => c.key));
const chart = name => keys({{ kind: "chart", spec: {{ chart: name }} }}).includes("headBg");
const number = target => keys({{ kind: "number", target }});
console.log(JSON.stringify([keys({{ kind: "text" }}).filter(k => /^(sub|foot|no)/.test(k)),
  chart("table"), chart("bar"),
  number("").includes("valueByTarget"), number("0.5").includes("valueByTarget")]));""")
    assert found == [[], True, False, False, True]


def test_table_words_stay_readable_on_chosen_colors() -> None:
    found = answers(f"""{CONTENTS}
const style = tileStyle({{ kind: "chart", style: {{ cellBg: "#ffffff", headBg: "#101010" }} }}, {{}});
const own = tileStyle({{ kind: "chart", style: {{ cellBg: "#ffffff", cellColor: "#123456" }} }}, {{}});
const light = c => parseInt(c.slice(1, 3), 16) > 128;
console.log(JSON.stringify([light(style.cellColor), light(style.headWords), own.cellColor, themeOn("")]));""")
    assert found == [False, True, "#123456", {}]


def test_a_row_that_needs_more_height_gets_it_for_all_its_tiles() -> None:
    # Two numbers side by side, then a tall tile beside two that are stacked; the lower one of those is a text.
    found = answers(f"""{CONTENTS}
console.log(JSON.stringify(stretchedRows([{{ start: 0, tall: 50, missing: 9 }}, {{ start: 0, tall: 50, missing: 7 }},
  {{ start: 50, tall: 90, missing: 0 }}, {{ start: 50, tall: 50, missing: 0 }},
  {{ start: 100, tall: 40, missing: 3 }}])));""")
    assert found == [59, 59, 93, 50, 43]


def test_a_table_search_keeps_the_names_that_hold_every_typed_word() -> None:
    found = answers(f"""{CONTENTS}
console.log(JSON.stringify(["", "test", "GOLD ath", "ath silver"].map(typed =>
  matchesSearch("gold.athletic_testing", typed))));""")
    assert found == [True, True, True, False]


def test_a_search_narrows_a_dialogs_list_but_never_picks_in_the_panel() -> None:
    found = answers(f"""{CONTENTS}
const list = (set, chosen) => {{
  let options = ["", "gold.games", "gold.players"].map(value => ({{ value, text: value || "Nothing" }})), at = chosen;
  const select = {{ dataset: {{ set }}, dispatched: 0, dispatchEvent() {{ this.dispatched++; }},
    get options() {{ return options; }}, replaceChildren(...lines) {{ options = lines; }},
    get value() {{ return options.some(o => o.value === at) ? at : ""; }},
    set value(next) {{ at = options.some(o => o.value === next) ? next : null; }},
    get selectedIndex() {{ return options.findIndex(o => o.value === at); }} }};
  return select;
}};
const run = (select, typed) => {{
  narrowList({{ value: typed, parentElement: {{ querySelector: () => select }} }});
  return [select.value, select.dispatched, select.options.length];
}};
const dialog = list(undefined, ""), panel = list("tile.table", "gold.games");
console.log(JSON.stringify([run(dialog, "play"), run(dialog, ""), run(panel, "play"), panel.selectedIndex]));""")
    assert found == [["gold.players", 1, 2], ["gold.players", 1, 3], ["", 0, 2], -1]


def test_the_panel_puts_the_main_boxes_on_the_first_tab_and_keeps_every_other_one() -> None:
    source = part("31d_format_panel.js", "const MAIN_BOXES", "const TILE_NAMES")
    found = answers(f"""{source}
const boxes = names => names.map(set => ({{ set }}));
const made = tabbedPanel([{{ title: "Words", boxes: boxes(["tile.text", "style.align"]), more: "button" }},
  {{ title: "Card style", tab: "Style", boxes: boxes(["style.bg", "place.w"]) }}], "text");
console.log(JSON.stringify(made.map(p => [p.title, p.tab, p.more ?? "", p.boxes.map(b => b.set)])));""")
    assert found == [
        ["Basics", "Basics", "button", ["tile.text", "place.w"]],
        ["Words", "Basics", "", ["style.align"]],
        ["Card style", "Style", "", ["style.bg"]],
    ]


def test_every_button_on_a_tile_does_something() -> None:
    editing, tiles = (
        shared("31c_dashboard_editing.js"),
        shared("31b_dashboard_tiles.js"),
    )
    menus = editing[editing.index("const TILE_MENU") : editing.index("const placeOf")]
    offered = re.findall(r'\["(\w+)", "', menus) + re.findall(r'data-do="(\w+)"', tiles)
    actions = editing[editing.index("const TILE_ACTIONS") : editing.index("const runAction")]
    assert {"format", "change", "copy", "delete"} <= set(offered)
    assert [name for name in offered if not re.search(rf"\b{name}:", actions)] == []


def test_one_tab_of_the_panel_is_on_show_and_the_first_where_the_name_is_unknown() -> None:
    found = answers(f"""{CONTENTS}
const made = (key, name) => ({{ dataset: {{ [key]: name }}, setAttribute(_, on) {{ this.on = on; }} }});
const names = ["Basics", "Style"];
const buttons = names.map(n => made("tabPick", n)), panels = names.map(n => made("tabPanel", n));
const root = {{ dataset: {{}}, querySelectorAll: s => (s === "[data-tab-pick]" ? buttons : panels) }};
console.log(JSON.stringify(["Style", "Data"].map(name => {{
  showTab(root, name);
  return [root.dataset.tab, buttons.map(b => b.on), panels.map(p => p.hidden)];
}})));""")
    assert found == [
        ["Style", ["false", "true"], [True, False]],
        ["Basics", ["true", "false"], [False, True]],
    ]


def test_every_setting_says_what_it_means() -> None:
    numbers = part("31d_format_panel.js", "const TILE_HELP", "/** Which clicks")
    places = part("31d_format_panel.js", "const placeBoxes", "function tileParts")
    found = answers(f"""{LOOKS}
{shared("31a_dashboard_contents.js")}
const TABLES = new Map(), QUERY_TABLE = "query", numericColumns = () => [], asOptions = () => [];
{numbers}
{places}
const axes = {{ x: {{ kind: "number" }}, y: {{ kind: "number", id: "y" }}, y2: {{ kind: "number" }} }};
const look = lookBoxes({{}}, {{ title: "", axes, marks: ["bar", "line"], legend: true }});
const every = [...TILE_CONTROLS, ...PAGE_CONTROLS, ...CHART_STYLE, ...look.words, ...look.axes,
  ...numberBoxes({{ agg: "mean" }}), ...placeBoxes({{ kind: "chart" }})];
console.log(JSON.stringify([every.length > 90, every.filter(one => !one.help).map(one => one.key ?? one.set)]));""")
    assert found == [True, []]


def test_a_box_shows_the_default_itself_and_never_the_word_automatic() -> None:
    found = answers(f"""{COMMON}
const esc = String, weight = [["", "Default"], ["600", "Semibold"]];
const colors = {{ set: "style.bg", label: "Background", kind: "color", value: "#000000", auto: "#ffffff" }};
const list = {{ set: "style.titleWeight", label: "Title weight", kind: "select", options: weight, auto: "600" }};
const size = {{ set: "style.titleSize", label: "Title size", kind: "number", auto: "13–18", help: "Size." }};
const shown = [list, size, colors].map(box => boxHtml(box));
console.log(JSON.stringify(shown));""")
    assert ">Semibold (default)</option>" in found[0]
    assert 'placeholder="13–18"' in found[1]
    assert 'data-tip="Size. Default: 13 to 18, depending on where it is used."' in found[1]
    assert ">Reset</button>" in found[2]
    for name in ("10a_style_boxes.js", "11a_titles_and_axes.js", "31a_dashboard_contents.js"):
        assert "Automatic" not in shared(name), name


def test_several_defaults_are_one_value_a_range_or_said_to_vary() -> None:
    rule = part("31d_format_panel.js", "function together", "/** The theme's value")
    found = answers(f"""const finite = Number.isFinite;
{rule}
console.log(JSON.stringify([[15, 15], [18, 13, 15], ["left", "600"], [""]].map(together)));""")
    assert found == [15, "13–18", "Varies", ""]


def test_a_chart_setting_no_chart_has_still_says_something() -> None:
    rule = part("31d_format_panel.js", "function unusedChartDefault", "/** `parts` with every box")
    found = answers(f"""const pageSettings = {{ CHOICES: {{ mono: {{ options: {{ plex: ["IBM Plex Mono"] }} }} }},
  value: () => "plex" }};
{rule}
const keys = ["lineWidth", "lineStyle", "pointSize", "barWidth", "barCorner", "targetWidth", "axisSize", "font"];
console.log(JSON.stringify(keys.map(unusedChartDefault)));""")
    assert all(shown != "" for shown in found)


def test_a_bars_rounding_is_read_when_each_corner_has_its_own() -> None:
    rule = part("11a_titles_and_axes.js", "const cornerOf", "/** What a chart shows")
    found = answers(f"""{rule}
console.log(JSON.stringify([{{ topLeft: 3, topRight: 3 }}, 4, undefined].map(cornerOf)));""")
    assert found == [3, 4, 0]


DRILL = f"""{CONTENTS}
const dash = {{ drilled: new Map(), style: {{}}, editing: false }};
const chartUnder = () => ({{}}), PICKABLE = new Set(["bar"]), loaded = [], said = [];
const TABLES = new Map([["t", {{ columns: ["venue", "season", "team"].map(name => ({{ name, role: "category" }})) }}]]);
const loadColumns = async (table, names) => Object.fromEntries(names.map(name => [name, ["Home", "2026"]]));
const dashNote = words => said.push(words), drillInto = (id, level) => loaded.push(level);
{part("31b_dashboard_tiles.js", "/** A tile's chart as it is drawn", "const DRAW_TILE")}
{part("31b_dashboard_tiles.js", "/** The field a level of drill-down", "function drillInto")}
{part("31b_dashboard_tiles.js", "/** A click on a pivot's row", "/** A click on a bar")}
const tile = {{ id: "a", kind: "chart", drill: ["team"], formats: {{ "": "one" }},
  spec: {{ table: "t", chart: "pivot", fields: {{ r1: "venue", r2: "season" }}, filters: [], opts: {{}} }} }};
"""


def test_an_opened_pivot_row_is_broken_down_by_the_next_column() -> None:
    found = answers(f"""{DRILL}
const home = {{ column: "venue", role: "category", values: ["Home"] }};
dash.drilled.set("a", [[home, {{ column: "season", role: "category", values: ["2026"] }}]]);
const spec = tileSpec(tile);
console.log(JSON.stringify([spec.fields, spec.filters.map(f => f.column), spec.opts.table.formats,
  tile.spec.fields.r1]));""")
    assert found == [{"r1": "team", "r2": ""}, ["venue", "season"], {"": "one"}, "venue"]


def test_a_row_opens_with_its_own_values_and_a_stale_or_missing_one_does_not() -> None:
    found = answers(f"""{DRILL}
await openRow({{ tile }}, [["venue", "Home"], ["season", "2026"]]);
await openRow({{ tile }}, [["team", "Home"]]);   // left over from a table drawn before
await openRow({{ tile }}, [["venue", "(missing)"]]);
dash.editing = true; await openRow({{ tile }}, [["venue", "Home"]]);
console.log(JSON.stringify([loaded.map(level => level.map(f => f.values[0])), said.length]));""")
    assert found == [[["Home", "2026"]], 1]


def test_a_table_tile_keeps_its_number_formats_and_offers_only_what_it_has() -> None:
    found = answers(f"""{CONTENTS}
{part("11a_titles_and_axes.js", "const NUMBER_FORMATS", "};")}}};
const tile = chart => ({{ kind: "chart", spec: {{ table: "t", chart, fields: {{}} }} }});
const keys = chart => styledParts(tile(chart)).find(([part]) => part === "Table")?.[1].map(one => one.key) ?? [];
const kept = cleanTile({{ ...tile("table"), formats: {{ runs: "two", won: "nonsense", day: "auto" }} }});
console.log(JSON.stringify([kept.formats, ["pivot", "table", "corr", "bar"].map(chart =>
  ["stripes", "noTotals", "tableSize"].filter(key => keys(chart).includes(key)))]));""")
    assert found == [
        {"runs": "two"},
        [["stripes", "noTotals", "tableSize"], ["stripes", "tableSize"], ["tableSize"], []],
    ]


def test_a_tables_chosen_number_format_is_for_numbers_only() -> None:
    rule = part("17_rows_table.js", "const plainWords", "const grids")
    found = answers(f"""const finite = Number.isFinite, isZoned = () => false, fmtCell = v => `as stored ${{v}}`;
const NUMBER_FORMATS = {{ two: ["", v => v.toFixed(2)] }};
{rule}
const number = {{ role: "numeric" }};
console.log(JSON.stringify([gridText(2, number, "two"), gridText(null, number, "two"), gridText(2, number),
  gridText("A", {{ role: "category" }}, "two"), plainWords("runs_scored")]));""")
    assert found == ["2.00", "as stored null", "as stored 2", "as stored A", "Runs scored"]


def test_a_few_rows_are_read_from_a_large_table_whatever_the_file_hands_over() -> None:
    rule = part("02_load_data.js", "async function readRows", "async function loadColumns")
    found = answers(f"""const isZoned = () => false, normalise = v => v, COMPRESSORS = {{}};
const fileParts = () => [{{ file: "f", bytes: 1 }}], fileBuffer = async name => name, asked = [];
const parquetRead = async ({{ rowStart, rowEnd, columns, onChunk }}) => {{
  asked.push([rowStart, rowEnd]);   // a whole row group arrives, not only the rows asked for
  for (const columnName of columns) onChunk({{ columnName, rowStart: 4, columnData: [4, 5, 6, 7, 8, 9] }});
}};
{rule}
const meta = {{ columns: [{{ name: "runs", role: "numeric" }}] }};
console.log(JSON.stringify([await readRows(meta, ["runs"], 6, 9), asked]));""")
    assert found == [{"runs": [6, 7, 8]}, [[6, 9]]]


def test_a_row_lists_the_rows_of_its_own_game_and_side() -> None:
    found = answers(f"""{COMMON}
const esc = String, dataTable = (head, rows) => JSON.stringify([head.map(([h]) => h), rows]);
const gridText = (value, info, format) => (format ? value.toFixed(1) : String(value));
const held = {{ game: [1, 2, 2, 2, 3], team: ["A", "A", "B", "A", "A"], ip: [1, 2, 3, 4, 5] }};
const columns = [{{ name: "team", role: "category" }}, {{ name: "ip", role: "numeric" }}];
const TABLES = new Map([["lines", {{ columns }}]]), loadColumns = async () => held;
const readRows = async (table, names, start, end) =>
  Object.fromEntries(names.map(name => [name, held[name].slice(start, end)]));
{part("31c_dashboard_editing.js", "/** The rows of one listed table", "// ---- between")}
const listed = {{ title: "Pitching", table: "lines", match: ["game", "team"], columns: [["ip", "IP", "one"]] }};
console.log(JSON.stringify([await detailTable(listed, {{ game: [2], team: ["A"] }}, 0),
  await detailTable(listed, {{ game: [9], team: ["A"] }}, 0)]));""")
    assert found == [
        '<h3>Pitching</h3>[["IP"],[["2.0"],["4.0"]]]',
        "<h3>Pitching</h3><p>Nothing is recorded.</p>",
    ]


def test_rows_open_only_outside_editing_and_only_with_the_listed_tables_on_the_page() -> None:
    rule = part(
        "31b_dashboard_tiles.js",
        "/** What the project lists under a row",
        "/** A table's rows are cells",
    )
    found = answers(f"""const dash = {{ editing: false }}, TABLES = new Map([["lines", {{}}]]);
const SETTINGS = {{ row_details: {{ games: [{{ table: "lines" }}, {{ table: "gone" }}] }} }};
{rule}
const tile = (chart, table) => ({{ spec: {{ chart, table }} }});
const tiles = [tile("table", "games"), tile("pivot", "games"), tile("table", "other"), {{}}];
const open = tiles.map(t => rowDetails(t).length);
dash.editing = true;
console.log(JSON.stringify([open, rowDetails(tile("table", "games")).length]));""")
    assert found == [[1, 0, 0, 0], 0]


TILES, EDITING = "31b_dashboard_tiles.js", "31c_dashboard_editing.js"


def dashboard_css() -> str:
    return (PAGE_FOLDER / "styles" / "6a_dashboard.css").read_text(encoding="utf-8")


def test_only_a_tile_held_by_its_grip_is_dragged_and_only_while_editing() -> None:
    found = answers(f"""const heard = {{}}, moved = [], dash = {{ editing: false }};
const grid = {{ addEventListener: (type, does) => {{ heard[type] = does; }} }};
let dragged = null;
{part(EDITING, '  grid.addEventListener("dragstart"', '  grid.addEventListener("dragover"')}
const tile = {{ matches: s => s === ".dash-tile", classList: {{ add() {{}} }}, dataset: {{ id: "a" }} }};
const picture = {{ matches: () => false, closest: () => tile }}, words = {{}};   // text has no matches()
const start = (target, editing) => {{
  dragged = null; dash.editing = editing;
  heard.dragstart({{ target, dataTransfer: {{ setData() {{}} }} }});
  return dragged === tile;
}};
console.log(JSON.stringify([start(picture, false), start(picture, true), start(words, false),
  start(tile, false), start(tile, true)]));""")
    assert found == [False, False, False, False, True]


def test_undo_and_redo_show_the_filters_that_are_stored() -> None:
    found = answers(f"""{CONTENTS}
{part("23_saved_queries.js", "const sameJson", "const queryList")}
const season = year => [{{ column: "season", role: "numeric", ...(year ? {{ min: year, max: year }} : {{}}) }}];
const made = (name, year) => ({{ name, tiles: [], filters: season(year), views: [] }});
let open = made("A", 2024);
const dash = {{ past: [made("A", 2026)], future: [], filters: season(2024) }};
const openDashboard = () => open, storeDashboard = (_, after) => {{ open = after; return true; }};
const history = {{ replaceState() {{}} }}, dashAddress = () => "", showDashboard = () => {{}};
{part(EDITING, "function stepBack", "function addTiles")}
const shown = () => dash.filters[0]?.min ?? null, seen = [];
stepBack(dash.past, dash.future); seen.push(shown());
stepBack(dash.future, dash.past); seen.push(shown());
open = made("A"); open.filters = []; dash.filters = []; dash.past = [made("A", 2024)];   // the filter was removed
stepBack(dash.past, dash.future); seen.push(shown());
open = made("New name", 2026); dash.filters = season(2023); dash.past = [made("A", 2026)];
stepBack(dash.past, dash.future); seen.push(shown());   // a step about the name leaves the visit's own value
console.log(JSON.stringify(seen));""")
    assert found == [2026, 2024, 2024, 2023]


FILTER_BAR = f"""{CONTENTS}
const esc = String, dashNote = () => {{}}, firstFilters = () => [];
const dash = {{ editing: false, picked: new Map(), filters: [] }};
{part(TILES, "const rangeValue", "const filterSource")}
"""


def test_a_date_is_used_once_its_year_is_typed_and_the_boxes_stay_meanwhile() -> None:
    found = answers(f"""{FILTER_BAR}
const boxes = ["min", "max"].map(end => ({{ dataset: {{ range: "0", end }}, value: "" }}));
let drawn = 0;
const bar = {{ dataset: {{}}, set innerHTML(_) {{ drawn++; }}, querySelector: () => null, insertAdjacentHTML() {{}},
  querySelectorAll: s => (s === "[data-range]" ? boxes : []) }};
const $ = () => bar, document = {{ activeElement: boxes[0] }};
const day = {{ column: "day", role: "date", max: "2022-01-01" }};
const show = min => {{ dash.filters = [{{ ...day, min }}]; renderFilterBar(); }};
show(); boxes[0].value = "typing"; show("2021-04-01");
const typing = [drawn, boxes.map(b => b.value)];
document.activeElement = null; show("2021-04-01");
console.log(JSON.stringify([typing, drawn, boxes[0].value,
  ["0002-04-01", "0202-04-01", "2021-04-01", ""].map(isTypedOut)]));""")
    assert found == [
        [1, ["typing", "2022-01-01"]],
        1,
        "2021-04-01",
        [False, False, True, True],
    ]
    assert 'target.type !== "date" || isTypedOut(target.value)' in shared(EDITING)


def test_an_unticked_value_stays_unticked_while_searching() -> None:
    found = answers(f"""const esc = String, VALUES_SHOWN = 200;
const dash = {{ filters: [{{ column: "team", values: ["Boston"] }}] }};
const filterSource = () => ({{}}), tileValues = async () => ["Boston", "New York", "Yale"];
{part(TILES, "/** Fills the list of a text filter", "/** Draws the whole tab again")}
let lines = [], built = false;
const list = {{ set innerHTML(html) {{
  lines = [...html.matchAll(/value="([^"]+)"( checked)?/g)].map(m => ({{ value: m[1], checked: !!m[2] }}));
}} }};
const box = {{ set innerHTML(html) {{ built = !!html; lines = []; }},
  querySelector: s => (s === ".dash-list" ? list : built ? {{}} : null), querySelectorAll: () => lines }};
const details = {{ dataset: {{ values: "0" }}, querySelector: () => box }}, seen = [];
const ticked = () => lines.filter(l => l.checked).map(l => l.value);
await fillValues(details); seen.push(ticked());
lines[0].checked = false;
for (const typed of ["y", "ya"]) {{ await fillValues(details, typed); seen.push(ticked()); }}
lines.find(l => l.value === "Yale").checked = true;
await fillValues(details, "new"); seen.push(ticked());
await fillValues(details); seen.push(ticked());   // opened again without Apply
console.log(JSON.stringify(seen));""")
    assert found == [["Boston"], [], [], ["Yale"], ["Boston"]]


def test_putting_back_the_original_can_be_undone() -> None:
    found = answers(f"""{CONTENTS}
const esc = String, DASH_FULL = "", said = [], dash = {{ name: "Team", removed: null }};
const ready = {{ name: "Team", tiles: [], ready: true }};
let own = [{{ name: "Team", tiles: ["mine"] }}, {{ name: "Other", tiles: [] }}];
const localDashboards = () => own, readyOnes = () => [ready], dashNote = words => said.push(words);
const openDashboard = () => own.find(e => e.name === dash.name) ?? ready;
const writeDashboards = list => {{ own = list; return true; }};
const chooseDashboard = name => {{ dash.name = name || "Team"; }};
const storeDashboard = (_, made) => {{ own = [...own, made]; return true; }};
{part(EDITING, "function deleteDashboard", "/** The name a filter is shown under")}
const seen = [];
deleteDashboard(); seen.push(openDashboard().tiles, said[0].includes('data-dash="undelete"'));
undeleteDashboard(); seen.push(openDashboard().tiles);
dash.name = "Other"; deleteDashboard(); undeleteDashboard(); seen.push(own.map(e => e.name), dash.name);
console.log(JSON.stringify(seen));""")
    assert found == [[], True, ["mine"], ["Team", "Other"], "Other"]


def test_the_bars_menu_opens_inside_a_narrow_screen() -> None:
    css = dashboard_css()
    narrow = css[css.index("@media screen and (max-width: 800px)") : css.index("@media print")]
    # its box is placed from the bar, which is as wide as the page, not from a button that may have wrapped to the left
    assert ".dash-bar { position: relative; }" in narrow
    assert ".dash-bar .dash-menu { position: static; }" in narrow


def test_a_dashboard_is_made_smaller_for_paper_and_not_cut() -> None:
    css = dashboard_css()
    wide = int(re.search(r"--paper-width: (\d+)px", css).group(1))  # type: ignore[union-attr]
    sheet, whole = re.search(
        r"zoom: calc\((\d+) / (\d+)\)", css[css.index("@media print") :]
    ).groups()  # type: ignore[union-attr]
    assert int(whole) == wide >= 1200  # as wide as on a screen, where every column and label fits
    assert int(sheet) <= 717  # an A4 sheet between Chrome's own margins


def test_a_chart_drawn_on_paper_gets_its_true_size() -> None:
    found = answers(f"""{CONTENTS}
let media = "screen", sizes = [];
const matchMedia = asked => ({{ matches: asked === media }}), dash = {{ picked: new Map(), drilled: new Map() }};
const tileTable = () => null, tileState = () => "", filtersOn = () => ({{ used: [], unused: [] }});
const DRAW_TILE = {{ chart: async () => ({{}}) }}, paintCard = () => {{}}, placeTiles = () => {{}};
const surf = {{ box: {{ clientWidth: 400, clientHeight: 300 }}, chart: {{ resize: (...size) => sizes.push(size) }} }};
{part(TILES, "const fitChart", "  card.out = out;")}}}
const card = {{ turn: 0, surf, tile: {{ kind: "chart" }} }};
await drawTile(card); media = "print"; await drawTile(card);
const heard = {{}}, addEventListener = (type, does) => {{ heard[type] = does; }}, on = new Set();
const grid = {{ classList: {{ add: c => on.add(c), remove: c => on.delete(c) }} }};
dash.cards = new Map([["a", card]]);
surf.chart.resize = (...size) => sizes.push([...size, ...on]);
{part(EDITING, "  const fitTiles", "  document.fonts")}
heard.beforeprint(); heard.afterprint();
console.log(JSON.stringify(sizes));""")
    assert found == [[400, 300], [400, 300, "dash-paper"], [400, 300]]


def test_a_chart_opened_on_the_explorer_leaves_the_dashboards_colors_behind() -> None:
    found = answers(f"""{DRILL}
dash.style = {{ bg: "#10233f", color1: "#ff8800" }};
const home = {{ column: "venue", role: "category", values: ["Home"] }};
dash.drilled.set("a", [[home]]);
const own = {{ ...tile, spec: {{ ...tile.spec, opts: {{ look: {{ color2: "#00ff00" }} }} }} }};
const spec = drilledSpec(own);
console.log(JSON.stringify([spec.opts, spec.fields.r1, spec.filters.length,
  Object.keys(tileSpec(own).opts.theme).length > 0]));""")
    assert found == [{"look": {"color2": "#00ff00"}}, "team", 1, True]
    assert "structuredClone(tile.spec) : drilledSpec(tile)" in shared(EDITING)


def test_a_tile_with_a_column_of_its_own_moves_and_keeps_the_others_in_place() -> None:
    found = answers(f"""{CONTENTS}
const tiles = [["a", 1], ["b", 4], ["c", 7], ["d", 10]].map(([id, x]) => ({{ id, w: 3, x }}));
const places = list => list.map(t => [t.id, t.x ?? 0]), once = movedTile(tiles, "a", 1);
console.log(JSON.stringify([places(once), places(movedTile(tiles, "d", 2)),
  places(movedTile(tiles, "a", -1)), places(movedTile(once, "a", 2))]));""")
    assert found == [
        [["b", 0], ["a", 0], ["c", 7], ["d", 10]],
        [["a", 1], ["b", 4], ["d", 0], ["c", 0]],
        [["a", 1], ["b", 4], ["c", 7], ["d", 10]],  # already first: nothing changes
        [["b", 0], ["c", 0], ["a", 0], ["d", 10]],  # moved a second time
    ]


def test_one_tiles_style_reaches_the_tiles_that_had_their_own() -> None:
    found = answers(f"""{CONTENTS}
const withLook = (spec, changes) => ({{ ...spec.opts,
  look: Object.fromEntries(Object.entries({{ ...spec.opts.look, ...changes }}).filter(([, v]) => v !== "")) }});
const chart = (id, style, look) => ({{ id, kind: "chart", style, spec: {{ chart: "bar", opts: {{ look }} }} }});
const board = {{ style: {{ gap: 20 }}, tiles: [chart("a", {{ bg: "#aa0000" }}, {{ color1: "#111111" }}),
  chart("b", {{ bg: "#00aa00", titleColor: "#222222" }}, {{ color1: "#333333", title: "Mine" }}),
  {{ id: "c", kind: "number", style: {{ bg: "#0000aa", arrows: "arrows" }} }}] }};
const changeDashboard = edit => edit(board), changeTile = () => {{}};
{part("31d_format_panel.js", "/** A tile without the colors", "function addNumber")}
styleAllLike(board.tiles[0]);
const [a, b, c] = board.tiles;
console.log(JSON.stringify([board.style, a.style, b.style, b.spec.opts.look, c.style]));""")
    assert found == [
        {"gap": 20, "bg": "#aa0000", "color1": "#111111"},
        {"bg": "#aa0000"},
        {},
        {"title": "Mine"},
        {"arrows": "arrows"},  # a chart has no arrows to give
    ]


def test_dragging_across_a_chart_filters_nothing_while_editing() -> None:
    found = answers(f"""const dash = {{ editing: false }}, listenToRows = () => {{}}, pick = () => {{}};
let chartOf;
const attachBrush = (_, getChart) => {{ chartOf = getChart; }}, node = {{ addEventListener() {{}} }};
{part(TILES, "function listenToChart", "/** Leaves only the chosen category")}
listenToChart({{ surf: {{ canvas: node, heat: node, chart: "chart" }}, tile: {{}} }});
const looking = chartOf();
dash.editing = true;
console.log(JSON.stringify([looking, chartOf()]));""")
    assert found == ["chart", None]


def test_a_full_dashboard_says_why_a_tile_is_not_duplicated() -> None:
    found = answers(f"""{CONTENTS}
const said = [], board = {{ tiles: Array.from({{ length: 39 }}, (_, i) => ({{ id: String(i) }})) }};
const openDashboard = () => board, placeOf = id => board.tiles.findIndex(t => t.id === id);
let steps = 0;
const dashNote = words => said.push(words), changeDashboard = edit => {{ steps++; edit(board); }};
{part(EDITING, "function duplicateTile", "const TILE_ACTIONS")}
duplicateTile(board.tiles[0]); duplicateTile(board.tiles[0]);
console.log(JSON.stringify([board.tiles.length, steps, said]));""")
    assert found == [40, 1, ["Not duplicated: a dashboard holds 40 tiles."]]


def test_a_number_says_how_many_rows_had_a_value() -> None:
    found = answers(f"""{CONTENTS}
const cols = {{ season: [2001, 2001, 2001, 2002], won: [1, 0, null, null] }}, keep = [0, 1, 2, 3];
const tile = {{ agg: "mean", column: "won", by: "season" }};
const rows = (changes, kept = keep) => numberOf({{ ...tile, ...changes }}, cols, kept, "numeric").rows;
console.log(JSON.stringify([rows({{}}, [0, 1, 2]), rows({{}}), rows({{ by: "" }}), rows({{ by: "", agg: "count" }}),
  numberOf(tile, cols, [0, 1, 2], "numeric").value]));""")
    assert found == [2, 0, 2, 4, 0.5]
