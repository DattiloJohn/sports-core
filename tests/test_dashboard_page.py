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
