# sports-core

Code that BaseballModel, NBA and NFL all need, kept in one place. Before this package each project
had its own copy, so a fix in one did not reach the others.

## What is inside

| File | In plain words |
|---|---|
| `downloads.py` | Websites sometimes fail for a moment. This waits a little and tries again. |
| `database.py` | Asks a project's database simple questions: does this table exist, how many rows does it have? |
| `settings.py` | Reads a project's settings (how much of the computer to use) and prints its progress messages. |
| `calibration.py` | Checks whether a "60% chance" really happens about 60% of the time, and whether one model really beats another. |
| `run_records.py` | Writes down which code and data produced a result, so it can be repeated. |
| `model_lists.py` | The lists of models to try, and the settings to try for each: one list for wins, one for total runs, one for winning margins, one for player and pitcher counts. |
| `model_search.py` | The search itself: tries every setting, corrects the predictions, blends the best boosters and picks a winner on games it has not learned from. |
| `agreed_models.py` | Notices when a list of models, a setting or a seed was changed by accident, and says what changed. |
| `run_models.py` | **The command that runs every project's searches** (see below). |
| `dashboard_server.py` | Shows a dashboard in the browser on this computer, and keeps the queries and charts saved on it. |
| `dashboard_export.py` | Says what each kind of database column becomes in a dashboard's files, and swaps in new files only when all are finished. |
| `dashboard_page/` | The page every dashboard shares: the Explorer, the Data tab, the charts, the themes and the settings box (see below). |

Nothing here is about one sport. Anything that is stays in that sport's project.

## Use it in a project

```python
import os

from sports_core.downloads import RetryPolicy, with_retries
from sports_core.settings import get_logger, read_runtime_settings

settings = read_runtime_settings(os.environ, prefix="NBA")  # reads NBA_N_JOBS, NBA_DUCKDB_THREADS
```

## Run every model with every setting

```bash
cd ~/sports-core && /Library/Frameworks/Python.framework/Versions/3.12/bin/python3 -m sports_core.run_models --list
```

`--list` shows every search and how many fits it takes, without running anything. In place of
`--list`, use:

| Write | To |
|---|---|
| `all` | run everything, one search after another |
| `BaseballModel`, `NBA` or `NFL` | run one project |
| `BaseballModel:totals` | run one search |
| `all --check` | try 2 settings per model to see that it works; nothing is saved |
| `NBA:win --again` | run a search again although it is already saved |
| `NBA --accept` | agree to a change you made to the models, their settings or the seed; runs nothing |

- **It is slow.** One NBA player-prop search has taken about 5 hours, and there are four, so `all`
  takes a day or more. Start with one search.
- A finished search is saved where the project looks for it, in place of an earlier one for the same
  data (for NBA's player props, the earlier one for that market). If the games and the list of models
  have not changed, the saved one is shown instead of running again. NFL's takes minutes, so it
  always runs, and only this command uses its file.
- If a search is saved but its winner is not, for example because a notebook has the warehouse open, the output says
  so. Run the same command again without `--again`: it stores the winner and does not repeat the search.
- A search saved some other way has no record of its list. The output says so, and `--again` makes sure.
- The output names the winner. The winner is picked on games set aside for choosing, so it is not
  always the model with the lowest test error in the table.
- `run_searches` keeps to the project's `N_JOBS` processors: one thread per worker process, also for
  HistGradientBoosting, which has no setting of its own for it (`cpu_cap` in `model_search.py`). NFL's
  own search calls `make_search` directly and is not covered.
- Ctrl-C stops everything. If one search fails, the rest still run, and the end of the output says which project failed.
- A search compares models. It does not change which model a project uses for its predictions.
- Not included: NFL's `wide_search`, which chose its adopted model, and the fixed models that are
  not searched (the Elo-based models, the two-part strikeout model). They keep their own commands.

To add a search, add it to `SEARCHES` in that project's `src/modeling/searches.py`. To change what
is tried in every project that shares a list, edit `model_lists.py`. After an
edit to a list, this command runs the searches saved with that list again.
After either change, that project's tests name what changed until you agree to it with `NBA --accept` (or the
project you changed). A change to a shared list affects every project that uses it.

## The page every dashboard shares

Baseball Analysis, NFL Analysis and every dashboard made with `dashboards.new_dashboard` (in BaseballModel) are one
page with different data. That page is kept once, in `src/sports_core/dashboard_page/page/`, cut into small files whose
first lines say in plain words what each is for:

| Folder | Holds |
|---|---|
| `html/` | the words, boxes and buttons |
| `styles/` | the colors, sizes and spacing |
| `scripts/` | what the page does; the numbers give the order in which the files are read |
| `stability/` | the Stat stability page: two statistics side by side, how soon each can be trusted and how well it predicts any statistic of the next season |

**First theme.** A dashboard opened on this computer starts in GitHub Light; a published one starts in the theme its
project built it with. A theme chosen in Settings stays in both.

**Themes.** Every theme is one line of colors in `00_theme_and_fonts.js`. Five of them change more than colors: Parchment
and Ember (`3_theme_details.css`), and Scorebook, Workstation and Contact sheet (`3a_design_themes.css`).

| Theme | Look |
|---|---|
| Scorebook | light: ruled boxes, fields that are a line to write on, dark green for what is chosen |
| Workstation | dark: small gaps and close rows, the tabs down the left edge |
| Contact sheet | light: white cards on gray, purple for what is chosen, the title and tabs on the left |

These three bring fonts of their own (`THEME_FONTS`), used until the viewer picks others in Settings. The tabs move to the left
only in a window wider than 1,100 pixels. No theme moves or hides what is inside a tab. The colors of chart series and
percentiles stay the same in every light theme, and in every dark one; only a chart's single series may take the theme's own color.

**Tooltips and defaults.** Every setting says what it means on hover, or when the keyboard reaches it (`help` beside each
control). A box with nothing chosen shows the value in force: the theme's size or color, the drawn chart's line width
and axis range, or the dashboard's own choice.

**Titles, axes and colors.** Under "Title, axes and colors" on the Explorer, or in the Format panel of a dashboard, a
viewer can write a chart's title and axis titles, set where the axes start and end, choose how numbers are written, add a
target line, and choose the colors, line and bar widths, point sizes, grid and font (`11a_titles_and_axes.js`). It is saved
with the chart. The words are not used while other columns are on show, where they would be wrong, and return with their
own columns; the colors and sizes stay. A range is offered on number and date axes; charts drawn as SVG
(heatmap, violin, regression) have titles only.

**Dashboard.** The Dashboard tab holds any number of dashboards, each with up to 40 tiles: charts, numbers (with a target
and the change since the step before), texts and images.

| File | Holds |
|---|---|
| `31a_dashboard_contents.js` | what a dashboard is made of and the rules for changing one |
| `31b_dashboard_tiles.js` | drawing the tiles, the filters over them, clicks and drags on a chart |
| `31c_dashboard_editing.js` | the buttons: add, change, move, undo, views, files, print |
| `31d_format_panel.js` | the Format panel: the words, numbers, colors, sizes and spacing of a tile or of the whole dashboard |
| `31e_dashboard_on_the_tile.js` | typing on the page itself: the dashboard's name, titles, subtitles and texts |

- **Editing on the page.** While editing, the dashboard's name and purpose and a tile's title, subtitle and text are typed where
  they stand (Enter keeps a title, Escape drops the change). The selected tile has buttons to duplicate or delete it and, on a
  chart, to change its data. An empty dashboard shows a slot for each kind of tile.
- **Format panel.** While editing, a click on a tile shows its settings on tabs, a setting to a row, with the ones changed
  most on the first tab (which those are is `MAIN_BOXES` in `31d`); a click beside the tiles shows the whole dashboard. Lists of tables have a search box. What is chosen for the dashboard holds for all tiles, and a tile's own choice goes before it. A new
  thing to style is one line in `TILE_STYLE`, `PAGE_STYLE` (`31a`) or `CHART_STYLE` (`11a`); its box, storage and check of
  files follow from that line. A ready-made dashboard uses only what a viewer can also set.
- **Table drill-down.** A Pivot tile with a column set under "A click opens a row into" opens the clicked row, broken
  down by that column, up to two levels, with "Back up" under the table. A subtotal row opens its first row column; the
  total row does not open. It works once editing is done.
- **Under a row of a Rows table.** A click or Enter on a row lists what the project's `row_details` setting names for
  that table, such as who played in a game, in a box over the page. Each listed table is matched on the columns it names and
  must be sorted by the first of them: only that stretch of its rows is read (`readRows`), so it can hold millions.
- **Table formatting.** The Table tab of a table tile sets the text size, row height, stripes, row lines and colors. A
  Rows tile also sets how each of its first 20 numeric columns is written (`formats` on the tile). A Pivot tile sets how its
  numbers are written, shading and hiding the total rows. Both can write column names as words. The Explorer's tables are not affected.
- A background the viewer chooses changes the automatic colors of the words on it, so that they stay readable.
- Texts and numbers get taller when their words need it, on the page and on paper. An uploaded image is made smaller (900 pixels) and kept in the
  dashboard.
- A filter works on every tile whose table has a column of that name and kind; the other tiles say that they are not
  filtered. The same goes for a click on a bar or a drag across a chart, which filters the other tiles.
- A filter can have a name and take one value from a menu. A tile can leave out some of the filters, such as a league table
  that shows every team; a click on its bars then chooses that team in the menu.
- A project's settings can hold **ready-made dashboards** (`ready_dashboards`), which every viewer starts with. A viewer's
  changes are kept as a copy, and "Put back the original" removes them.
- While editing, a filter's value becomes the dashboard's own. Otherwise it lasts for the visit, and "Reset filters" goes
  back to the dashboard's own.
- Dashboards are saved where saved charts are: in `serve.py`'s file (`saved-dashboards`), or in the viewer's own browser
  on a hosted page. "Save as a file" moves one to someone else.
- There are no accounts, so no permissions, row-level security, audit log, emailed reports or alerts, or editing together.
  Those need a server that knows who is asking.

**Leaderboard.** `28b_leaderboard.js` draws one table, a row per player and a column per statistic, colored by percentile.
A dashboard that wants it adds the tab and calls `leaderboard()` with a `source` saying where its cards are; the top of the
file lists what a source holds.

**Stat stability.** `stability_page(title, settings, data)` makes the finished page from the project's numbers and its
`stat_stability_settings.js` (the kinds of player, the units and the two statistics shown first). The dashboard shows it
in its Stat stability tab.

The Explorer tab has three parts. On the left, a strip with the kinds of chart; beside it, the charts of the open kind and
the controls; on the right, the chart, with Summary, Rows, Chart board, Join tables and SQL in one box under it. A chart
is added in `05_chart_menu.js`, and its picture in `05a_chart_icons.js`.

A dashboard keeps only what the others do not have, in a folder of its own: its settings (team colors, first chart, the
notes for the AI) and its own tabs, such as the player card. The top of `dashboard_page/__init__.py` says which files that
folder may hold, and `SETTINGS` in `page/scripts/01_page_setup.js` lists every setting.

**A change to the page reaches every dashboard, so follow all of these steps:**

1. Change the file here, raise `version`, and run the checks at the end of this README.
2. Install (next section). Nothing changes on a dashboard until this is done.
3. Rebuild each dashboard and run its project's tests. A dashboard's own scripts may use any function of the shared
   page, so renaming or removing one here can break a tab there; those tests notice.

The scheduled morning jobs rebuild and upload the pages, so an installed change goes online the next morning by itself.

## Install, and after every change

The projects use an installed copy, not this folder, so a half-finished edit cannot break their
scheduled jobs. Use the full paths below: plain `python3` can be a different Python on this Mac, and the
jobs would keep the old copy. **After a change here, raise `version` in `pyproject.toml`, run the checks, and install again:**

```bash
/Library/Frameworks/Python.framework/Versions/3.12/bin/python3 -m pip install --no-deps ~/sports-core
```

NBA's notebooks use their own Python, which needs the same install:

```bash
~/NBA/.venv/bin/python -m pip install --no-deps ~/sports-core
```

## Checks

```bash
cd ~/sports-core && PY=/Library/Frameworks/Python.framework/Versions/3.12/bin/python3 && $PY -m pytest -q && $PY -m mypy && $PY -m ruff check . && $PY -m ruff format --check .
```

## Before adding something

- At least two projects or dashboards need it, and their versions give the same results. The lists of models for
  baseball totals and margins are here too, so that all the lists are in one place.
- The warehouses decide whether a table is out of date from the files that built it, and they do
  not watch this package. Do not move code here that decides what goes into a table.
