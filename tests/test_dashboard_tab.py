"""The Dashboard tab and the titles and axes a viewer writes: their rules, run by node on a stand-in page."""

from __future__ import annotations

import json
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
