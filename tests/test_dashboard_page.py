"""The page every dashboard shares: how it is put together, and rules its files must keep."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from sports_core.dashboard_page import (
    GAP,
    PAGE_FOLDER,
    PageLook,
    fill,
    page_template,
    script_safe_json,
    stability_page,
)

LOOK = PageLook(short_name="shop", title='Tom & "Ann" <Shop>', theme="parchment", text_size=110)
THEMES = (PAGE_FOLDER / "scripts" / "00_theme_and_fonts.js").read_text(encoding="utf-8")
NODE = shutil.which("node")


def own_file(folder: Path, name: str, text: str) -> None:
    (folder / name).parent.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(text, encoding="utf-8")


def contrast(one: str, other: str) -> float:
    """How well two colors can be told apart (WCAG): 1 is not at all, and text needs 4.5."""

    def brightness(color: str) -> float:
        digits = color[1:] if len(color) == 7 else "".join(2 * digit for digit in color[1:])
        parts = [int(digits[i : i + 2], 16) / 255 for i in (0, 2, 4)]
        linear = [p / 12.92 if p <= 0.04045 else ((p + 0.055) / 1.055) ** 2.4 for p in parts]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]

    low, high = sorted((brightness(one), brightness(other)))
    return (high + 0.05) / (low + 0.05)


def test_only_the_data_and_the_stability_page_are_left_to_fill() -> None:
    page = page_template(LOOK)
    assert sorted(GAP.findall(page)) == ["DATA", "STABILITY_PAGE"]
    assert "<title>Tom &amp; &quot;Ann&quot; &lt;Shop&gt;</title>" in page
    assert 'data-dashboard="shop" data-first-theme="parchment" data-first-text-size="110"' in page


def test_a_dashboards_own_files_take_their_place_among_the_shared_ones(tmp_path: Path) -> None:
    own_file(tmp_path, "scripts/30a_games.js", "/* own script */\n")
    own_file(tmp_path, "scripts/.notes.js", "/* hidden */\n")
    own_file(tmp_path, "styles/9_games.css", "/* own style */\n")
    for name in ("first_tabs", "more_tabs", "last_tabs", "more_panels"):
        own_file(tmp_path, f"html/{name}.html", f"<!-- own {name} -->\n")
    page = page_template(LOOK, tmp_path)
    before, after = (
        (PAGE_FOLDER / "scripts" / name).read_text(encoding="utf-8").splitlines()[0]
        for name in ("30_several_charts.js", "31_saved_charts.js")
    )
    assert page.index(before) < page.index("/* own script */") < page.index(after)
    assert page.index("/* own style */") < page.index("</style>")
    tabs = [
        'id="tab-explorer"',
        "own first_tabs",
        'id="tab-data"',
        "own more_tabs",
        'id="tab-stability"',
        "own last_tabs",
    ]
    places = [page.index(tab) for tab in tabs]
    assert places == sorted(places)
    assert "own more_panels" in page
    assert "hidden" not in page.split("own script")[1].splitlines()[0]
    assert "/* hidden */" not in page


def test_a_file_with_the_name_of_a_shared_one_is_refused(tmp_path: Path) -> None:
    own_file(tmp_path, "scripts/05_chart_menu.js", "")
    with pytest.raises(ValueError, match=r"05_chart_menu\.js: the shared page has a file"):
        page_template(LOOK, tmp_path)


def test_filled_text_is_not_searched_for_gaps() -> None:
    assert fill("__A__ __B__ __C__", {"A": "__B__", "B": "x"}) == "__B__ x __C__"


def test_data_cannot_end_the_script_it_sits_in() -> None:
    assert script_safe_json({"a": "</script>é"}) == '{"a":"\\u003c/script>é"}'


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_the_scripts_are_valid_javascript() -> None:
    scripts = re.findall(r'<script(?: type="module")?>\n(.*?)</script>', page_template(LOOK), re.S)
    assert len(scripts) == 2
    for script in scripts:
        checked = subprocess.run(
            [str(NODE), "--check", "--input-type=module", "-"],
            input=script, capture_output=True, text=True, check=False,
        )  # fmt: skip
        assert checked.returncode == 0, checked.stderr


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_every_chart_and_kind_of_chart_has_its_own_picture() -> None:
    names = ("05_chart_menu.js", "05a_chart_icons.js")
    menu, icons = ((PAGE_FOLDER / "scripts" / name).read_text(encoding="utf-8") for name in names)
    script = f"""const AGGREGATIONS = {{}};
{menu}{icons}
const kinds = Object.values(CHARTS).map(chart => chart.group || "Basic");
const answers = [Object.keys(CHARTS), Object.keys(CHART_ICONS), kinds, Object.keys(CHART_GROUPS)];
console.log(JSON.stringify([...answers, Object.values(CHART_ICONS)]));"""
    run = subprocess.run(
        [str(NODE), "--input-type=module", "-"], input=script, capture_output=True, text=True, check=True
    )  # fmt: skip
    charts, pictured, kinds, pictured_kinds, pictures = json.loads(run.stdout)
    assert sorted(charts) == sorted(pictured)
    assert set(kinds) == set(pictured_kinds)
    assert len(set(pictures)) == len(pictures)


def test_every_tab_under_the_chart_opens_a_panel() -> None:
    page = page_template(LOOK)
    opened = re.findall(
        r'id="under-[a-z]+" aria-controls="([a-z]+-card)" aria-selected="(\w+)"', page
    )
    assert [name for name, chosen in opened if chosen == "true"] == ["summary-card"]
    assert len(opened) == 5
    for name, chosen in opened:
        panel = re.search(rf'<div id="{name}" role="tabpanel"[^>]*>', page)
        assert panel is not None
        assert (" hidden" in panel[0]) == (chosen == "false")


@pytest.mark.parametrize(
    "file", [p for p in PAGE_FOLDER.rglob("*.*") if p.name[0] != "."], ids=lambda file: file.name
)
def test_every_file_opens_with_an_explanation_and_names_no_sport(file: Path) -> None:
    text = GAP.sub("", file.read_text(encoding="utf-8"))
    assert re.match(r"(<!doctype html>\n)?(/\*|<!--) \S", text)
    assert not re.search(r"(?i)\b(nfl|mlb|nba|baseball|football|statcast|pff)\b", text)


def test_a_rule_for_narrow_screens_adjusts_something_the_shared_styles_define() -> None:
    """A dashboard's own styles come later and would win: its narrow-screen rules belong beside them."""
    styles = "".join(
        p.read_text(encoding="utf-8") for p in sorted(PAGE_FOLDER.glob("styles/*.css"))
    )
    styles = re.sub(r"/\*.*?\*/", "", styles, flags=re.S)
    narrow = re.compile(r"@(?:media|container)[^{]*\{((?:[^{}]*\{[^{}]*\})*)\s*\}")
    inside, outside = " ".join(narrow.findall(styles)), narrow.sub("", styles)
    classes = [set(re.findall(r"\.([a-z][\w-]+)", text)) for text in (inside, outside)]
    assert classes[0]
    assert classes[0] - classes[1] == set()


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_two_side_by_side_rank_against_everyone_and_say_what_is_not_held() -> None:
    parts = (PAGE_FOLDER / "scripts" / "28a_side_by_side.js").read_text(encoding="utf-8")
    script = f"""const finite = Number.isFinite, esc = String, fmt = String;
{parts.split("// ---------------------------------------------------------------- the Compare tab")[0]}
const everyone = [{{ a: 1, b: 5 }}, {{ a: 2, b: 5 }}, {{ a: 3, b: null }}, {{ a: 4, b: 9 }}];
const statistics = [{{ key: "a", label: "wins" }}, {{ key: "b", label: "losses", lower: true }}];
const card = twoSideBySide(everyone, [["One", everyone[0]], ["Three", everyone[2]]], statistics);
console.log(JSON.stringify([...card.matchAll(/aria-label="([^"]+)"/g)].map(found => found[1])));"""
    run = subprocess.run(
        [str(NODE), "--input-type=module", "-"],
        input=script, capture_output=True, text=True, check=True,
    )  # fmt: skip
    assert json.loads(run.stdout) == [
        "wins · One: 1 · 13th percentile",
        "losses · One: 5 · 67th percentile (lower is better)",
        "wins · Three: 3 · 63rd percentile",
        "losses · Three: not held",
    ]


def test_ember_puts_the_dates_and_the_counts_under_the_title_in_boxes() -> None:
    styles = (PAGE_FOLDER / "styles" / "3_theme_details.css").read_text(encoding="utf-8")
    for facts in (".facts .times > span", ".facts > span:not(.times)"):
        rule = styles.split(f':root[data-theme="ember"] {facts} {{')[1].split("}")[0]
        assert "border-radius: 999px" in rule


def test_links_buttons_and_sql_numbers_are_readable_in_every_theme() -> None:
    styles = (PAGE_FOLDER / "styles" / "1_colors_and_themes.css").read_text(encoding="utf-8")
    numbers, texts = (
        re.findall(rf'"--{name}": "(#\w+)"', THEMES) for name in ("sql-number", "red-text")
    )
    themes = []
    lines = re.findall(r'^    "[a-z-]+": \[("[^"]+", "(?:light|dark)", .*)\],$', THEMES, re.M)
    for line in lines:
        _, mode, surface, wash, *_, accent, on_accent, _ = re.findall(r'"([^"]+)"', line)
        number = "#4f3fb8" if '"Parchment"' in line else numbers[mode == "dark"]
        themes.append((surface, wash, accent, on_accent, number, texts[mode == "dark"]))
    named = [
        re.findall(rf"--{name}: (#\w+);", styles)
        for name in ("surface", "wash", "accent", "on-accent", "sql-number", "red-text")
    ]
    themes += zip(*named, strict=True)
    assert len(themes) == len(lines) + 3  # and light, dark and "same as the computer"
    for surface, wash, accent, on_accent, *sql in themes:
        assert min(contrast(color, wash) for color in sql) >= 4.5
        assert min(contrast(accent, other) for other in (surface, wash, on_accent)) >= 4.5


def test_the_design_themes_are_readable_on_the_page_behind_the_cards() -> None:
    """Scorebook, Workstation and Contact sheet name a page color, and words stand right on it."""
    styles = (PAGE_FOLDER / "styles" / "3a_design_themes.css").read_text(encoding="utf-8")
    pages = dict(re.findall(r':root\[data-theme="([a-z-]+)"\] \{ --page: (#\w+);', styles))
    assert set(pages) == {"scorebook", "workstation", "contact-sheet"}
    for theme, page in pages.items():
        line = re.search(rf'^    "{theme}": \[(.*)\],$', THEMES, re.M)
        assert line, theme
        _, _, surface, wash, _, _, *words, _, _ = re.findall(r'"([^"]+)"', line[1])
        assert len(words) == 4  # ink, second ink, muted words and links
        assert (
            min(contrast(word, ground) for word in words for ground in (page, surface, wash)) >= 4.5
        )


def test_the_design_themes_leave_a_pressed_button_its_color() -> None:
    """A rule that paints every quiet button also painted "Done editing" white on white."""
    styles = (PAGE_FOLDER / "styles" / "3a_design_themes.css").read_text(encoding="utf-8")
    painted = [
        line
        for line in styles.splitlines()
        if "button.ghost" in line and "{" in line and "radius" not in line
    ]
    assert painted
    assert all(':not([aria-pressed="true"])' in line for line in painted)


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_a_theme_brings_its_fonts_until_the_viewer_picks_others() -> None:
    script = f"""const source = {json.dumps(THEMES)};
const look = saved => {{
  const links = [], own = {{}};
  const head = {{ append: node => {{ if (node.href) links.push(node.href.match(/family=([^:]+)/)[1]); }} }};
  const root = {{ dataset: {{ dashboard: "shop", firstTheme: "light", firstTextSize: "100" }},
    setAttribute() {{}}, removeAttribute() {{}},
    style: {{ setProperty: (name, value) => {{ own[name] = value; }},
      removeProperty: name => {{ delete own[name]; }} }} }};
  const window = {{ location: {{ hostname: "example.com" }} }};
  new Function("window", "document", "localStorage", source)(window,
    {{ documentElement: root, head, createElement: () => ({{}}) }}, {{ getItem: () => JSON.stringify(saved) }});
  return [links, own["--body"] ?? "theme", window.pageSettings.usesGoogleFonts()];
}};
console.log(JSON.stringify([look({{ theme: "scorebook", font: "plex", heading: "archivo" }}),
  look({{ theme: "scorebook", font: "arial", heading: "arial" }}),
  look({{ theme: "scorebook", font: "plexsans", heading: "arial" }}),
  look({{ theme: "nord", font: "plex" }})]));"""
    plex = '"IBM Plex Sans", -apple-system, "Segoe UI", sans-serif'
    assert run_node(script) == [
        [["Barlow", "Barlow+Condensed"], "theme", True],
        [[], "Arial, Helvetica, sans-serif", False],
        [[], plex, False],
        [[], "theme", False],
    ]


def run_node(script: str) -> object:
    """What the script prints, run by node and read as JSON."""
    run = subprocess.run(
        [str(NODE), "--input-type=module", "-"],
        input=script, capture_output=True, text=True, check=True,
    )  # fmt: skip
    return json.loads(run.stdout)


def test_the_stability_page_holds_the_data_the_settings_and_its_own_parts() -> None:
    page = stability_page("A & B", 'const SPORT = { name: "Chess" };\n', {"n": "</script>"})
    assert "<title>A &amp; B</title>" in page
    assert 'const DATA = {"n":"\\u003c/script>"};\nconst SPORT = { name: "Chess" };\n' in page
    assert page.count("</script>") == 2  # the chart library's and the page's own
    script, layout = page.split("<script>")[1], page.split("<script>")[0]
    for name in set(re.findall(r'\$\("([\w-]+)"\)', script)):
        assert f'id="{name}"' in layout, name


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_the_stability_verdict_claims_only_what_the_numbers_show() -> None:
    source = (PAGE_FOLDER / "stability" / "3_page.js").read_text(encoding="utf-8")
    start = source.index("/** How well a correlation of this size")
    parts = source[start : source.index("function showVerdict(")]
    script = f"""const count = String;
{parts}
const range = (ci_low, ci_high) => ({{ ci_low, ci_high }});
const base = {{ names: ["A", "B"], unitNames: ["hands", "hands"], points: [10, 150], farthest: [600, 600],
  seasons: [range(0.8, 0.9), range(0.4, 0.5)], target: null }};
const say = changes => verdict({{ ...base, ...changes }});
console.log(JSON.stringify([say({{}}), say({{ target: "wins" }}),
  say({{ points: [100, 110], seasons: [range(0.4, 0.6), range(0.5, 0.7)] }}),
  say({{ points: [null, 20], seasons: [null, range(0.4, 0.6)] }}), say({{ points: [null, null] }}),
  say({{ unitNames: ["hands", "days"] }}),
  say({{ seasons: [range(0.1, 0.2), range(-0.7, -0.5)], target: "wins" }}),
  say({{ seasons: [range(0.1, 0.2), range(-0.7, -0.5)] }}),
  say({{ seasons: [range(-0.1, 0.2), range(-0.2, 0.1)] }}),
  say({{ seasons: [range(0.1, 0.4), range(-0.2, 0.3)], target: "wins" }})]));"""
    faster = "A settles about 15 times faster than B."
    assert run_node(script) == [
        f"{faster} A is more likely to repeat the next season.",
        f"{faster} A is the better guide to next season's wins.",
        "A and B settle at about the same speed. "
        "There is no clear difference in how well they repeat the next season.",
        "B reaches half signal after 20 hands; A does not within 600 hands. "
        "There are too few pairs of seasons to compare the two on next season.",
        "Neither A nor B reaches half signal in the samples we have. "
        "A is more likely to repeat the next season.",
        "A reaches half signal after 10 hands, and B after 150 days. "
        "A is more likely to repeat the next season.",
        # a strong opposite match is a good guide to another stat, but it is not repeating
        f"{faster} B is the better guide to next season's wins.",
        f"{faster} A is more likely to repeat the next season.",
        f"{faster} Neither clearly repeats the next season.",
        f"{faster} Only A shows a clear link to next season's wins.",
    ]


def test_the_leaderboard_makes_every_control_it_uses() -> None:
    source = (PAGE_FOLDER / "scripts" / "28b_leaderboard.js").read_text(encoding="utf-8")
    made = set(re.findall(r'id="(lb-[\w-]+)"', source))
    assert set(re.findall(r'\$\("(lb-[\w-]+)"\)', source)) <= made
    assert {"lb-kind", "lb-sort", "lb-season", "lb-limit", "lb-qualified", "lb-groups"} <= made


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_the_leaderboard_draws_the_answer_asked_for_last_and_marks_each_value() -> None:
    """Run on a stand-in page: each element only remembers what is written to it."""
    scripts = PAGE_FOLDER / "scripts"
    board = (scripts / "28b_leaderboard.js").read_text(encoding="utf-8")
    colors = (
        (scripts / "28a_side_by_side.js")
        .read_text(encoding="utf-8")
        .split("/** The percentile bar")[0]
    )
    script = f"""const esc = String, CSS = {{ escape: String }}, document = {{}};
const cached = (key, load) => load();
const box = {{ left: 0, right: 0 }};
const element = () => ({{ innerHTML: "", textContent: "", dataset: {{}}, on: {{}}, focus() {{}}, contains: () => false,
  addEventListener(type, act) {{ this.on[type] = act; }}, getBoundingClientRect: () => box,
  querySelector(what) {{ return what === "details" ? null : (this.inside ??= element()); }} }});
const page = {{}}, $ = id => (page[id] ??= element());
{colors}
{board}
const row = (line, stat, value, percentile, more = {{}}) => ({{ line, place: line, total: 1500, level: 1,
  season: 2024, id: line, name: "P" + line, stat, value, percentile, qualified: true, ...more }});
const answers = {{ 2024: [row(1, "wins", 9, 90), row(1, "losses", 1, 80),
    row(2, "wins", 7, 20, {{ qualified: false }})],
  2023: [row(1, "wins", 5, 50)] }};
const waits = {{ 2024: 0, 2023: 30 }};
const snapshotRows = async sql => {{
  const season = /season (\\d+)/.exec(sql)[1];
  await new Promise(done => setTimeout(done, waits[season]));
  return sql.includes("GROUP BY stat") ? [{{ stat: "wins", n: 2 }}, {{ stat: "losses", n: 1 }}] : answers[season];
}};
leaderboard({{ kinds: [["a", "All"]], everyone: () => false, noun: (kind, many) => many ? "players" : "player",
  stats: async () => [{{ stat: "wins", label: "Wins", section: "Record", direction: "higher" }},
    {{ stat: "losses", label: "Losses", section: "Record", direction: "lower" }}],
  seasons: async () => [2024, 2023], cells: ({{ season }}) => `season ${{season}}`, facts: () => [],
  link: row => row.name, write: row => row.value }});
const pause = () => new Promise(done => setTimeout(done, 90));
const choose = (id, value) => $("lb-controls").on.change({{ target: {{ id, value }} }});
await pause();
const first = [$("lb-body").innerHTML, $("lb-status").textContent];
choose("lb-season", "2023"); choose("lb-season", "2024");   // the slow answer comes last and is not drawn
await pause();
const last = $("lb-body").innerHTML;
choose("lb-season", "1990");   // no such season: the latest
await pause();
console.log(JSON.stringify({{ first, stale: last !== first[0], unknown: $("lb-body").innerHTML === first[0] }}));"""
    found = run_node(script)
    assert isinstance(found, dict)
    table, status = found["first"]
    assert not found["stale"]
    assert found["unknown"]
    assert table.count('aria-sort="descending"') == 1
    assert 'aria-sort="descending"><button type="button" data-stat="wins"' in table
    good, poor = re.findall(r'<td class="num cell[^>]*>\d+ <small>\d+</small>', table)
    assert "--pc-high) 80%" in good and good.endswith("9 <small>90</small>")
    assert "cell faded" in poor and "--pc-low) 60%" in poor
    assert "Show 500 more" in table
    assert status.startswith("Wins, highest first · first 2 of 1,500 players with a value")


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_a_dashboard_on_this_computer_starts_in_github_light() -> None:
    """Its published copy keeps the theme it was built with, and a theme the viewer chose stays in both."""
    script = f"""const source = {json.dumps(THEMES)};
const first = (hostname, saved) => {{
  const node = {{ dataset: {{ dashboard: "shop", firstTheme: "parchment-dark", firstTextSize: "100" }},
    style: {{ setProperty() {{}}, removeProperty() {{}} }}, setAttribute() {{}},
    removeAttribute() {{}}, append() {{}} }};
  const window = {{ location: {{ hostname }} }};
  const document = {{ documentElement: node, head: node, createElement: () => ({{}}) }};
  const localStorage = {{ getItem: () => JSON.stringify(saved) }};
  new Function("window", "document", "localStorage", source)(window, document, localStorage);
  return window.pageSettings.value("theme");
}};
console.log(JSON.stringify([first("localhost", null), first("example.com", null),
  first("127.0.0.1", {{ theme: "parchment-dark", look: 0 }}),
  first("localhost", {{ theme: "parchment-dark", look: 1 }}),
  first("localhost", {{ theme: "nord", look: 0 }})]));"""
    run = subprocess.run(
        [str(NODE), "-"], input=script, capture_output=True, text=True, check=False
    )
    assert run.returncode == 0, run.stderr
    assert json.loads(run.stdout) == [
        "github-light",
        "parchment-dark",
        "github-light",  # saved while parchment dark was the first theme: not a choice
        "parchment-dark",  # chosen since
        "nord",
    ]
