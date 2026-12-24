"""The page every dashboard shares: its layout, styles and scripts, and the code that joins them.

In plain words: all the dashboards are one page with different data. ``page/`` holds that page, cut into small
files. A dashboard adds a folder of its own with only what the others do not have, and :func:`page_template`
puts the two together. A correction in ``page/`` reaches every dashboard at its next build.

A dashboard's own folder may hold:

* ``styles/*.css`` and ``scripts/*.js``, placed among the shared files in the order of their names, so
  ``30a_games.js`` runs after ``30_several_charts.js``;
* ``html/first_tabs.html``, buttons right after "Explorer", and ``html/more_tabs.html`` and
  ``html/last_tabs.html``, buttons before and after "Stat stability";
* ``html/more_panels.html``, what those tabs open.

Everything shares one script, so a dashboard's own file may use any function of the shared ones, and may not
have a function or a file of the same name. The values a dashboard can change are listed under ``SETTINGS`` in
``page/scripts/01_page_setup.js``.
"""

from __future__ import annotations

import json
import re
from html import escape
from pathlib import Path
from typing import Annotated, Final

from pydantic import BaseModel, ConfigDict, StringConstraints

PAGE_FOLDER: Final[Path] = Path(__file__).parent / "page"
THEME_SCRIPT: Final[str] = "00_theme_and_fonts.js"
GAP: Final[re.Pattern[str]] = re.compile(r"__([A-Z_]+)__")
"""A gap in the page, written as a name in capitals between double underscores."""
OWN_HTML: Final[tuple[str, ...]] = ("first_tabs", "more_tabs", "last_tabs", "more_panels")
"""The HTML files a dashboard may add; each fills the gap of the same name."""


class PageLook(BaseModel):
    """The name of a dashboard, and what a first-time visitor sees."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")

    short_name: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]+$")]
    """Starts the name of everything the page saves in the browser: changing it loses what viewers saved."""
    title: str
    theme: str
    text_size: int
    past_first_themes: tuple[str, ...] = ()
    """The first themes of each earlier look, such as ``"system ember"``: saved ones give way to ``theme``."""


def script_safe_json(value: object) -> str:
    """``value`` as JSON whose text cannot end the ``<script>`` element it sits in."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def fill(text: str, values: dict[str, str]) -> str:
    """``text`` with each gap named in ``values`` filled. What goes in is not searched for gaps."""
    return GAP.sub(lambda gap: values.get(gap[1], gap[0]), text)


def joined(folder: str, own_folder: Path | None = None) -> str:
    """The shared files of one kind and a dashboard's own, one after the other in the order of their names.

    Raises:
        ValueError: If the dashboard has a file with the name of a shared one.
    """
    files = {path.name: path for path in (PAGE_FOLDER / folder).iterdir()}
    own = own_folder / folder if own_folder else None
    for path in own.iterdir() if own and own.is_dir() else ():
        if path.name in files:
            raise ValueError(f"{path}: the shared page has a file of this name; give it another")
        files[path.name] = path
    wanted = [
        files[name]
        for name in sorted(files)
        if name[0].isdigit() and name != THEME_SCRIPT  # not a hidden file, and not the theme script
    ]
    return "".join(path.read_text(encoding="utf-8") for path in wanted)


def page_template(look: PageLook, own_folder: Path | None = None) -> str:
    """The whole page of one dashboard, with the gaps ``__DATA__`` and ``__STABILITY_PAGE__`` left to fill.

    Args:
        look: The dashboard's name and first look.
        own_folder: The dashboard's own files (see the top of this file), if it has any.

    Raises:
        ValueError: If a file of the dashboard's own has the name of a shared one.
    """
    html = fill(joined("html"), {name.upper(): own_html(own_folder, name) for name in OWN_HTML})
    return fill(
        (PAGE_FOLDER / "page.html").read_text(encoding="utf-8"),
        {
            "STYLES": joined("styles", own_folder),
            "THEME_AND_FONTS": (PAGE_FOLDER / "scripts" / THEME_SCRIPT).read_text(encoding="utf-8"),
            "HTML": html.replace("__TITLE__", escape(look.title)),
            "SCRIPTS": joined("scripts", own_folder),
            "SHORT_NAME": look.short_name,
            "TITLE": escape(look.title),
            "THEME": look.theme,
            "TEXT_SIZE": str(look.text_size),
            "PAST_FIRST_THEMES": ",".join(look.past_first_themes),
        },
    )


def own_html(own_folder: Path | None, name: str) -> str:
    """The dashboard's own HTML file called ``name``, or nothing when it has none."""
    path = own_folder / "html" / f"{name}.html" if own_folder else None
    return path.read_text(encoding="utf-8") if path and path.is_file() else ""
