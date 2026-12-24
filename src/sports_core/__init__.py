"""Code shared by the BaseballModel, NBA and NFL projects.

* :mod:`sports_core.downloads`: try a download again when the internet or a website hiccups.
* :mod:`sports_core.database`: ask the project's database a question and get a clean answer.
* :mod:`sports_core.settings`: read a project's settings and print its progress messages.
* :mod:`sports_core.calibration`: check whether predicted chances match what really happened.
* :mod:`sports_core.run_records`: note exactly which code and data produced a result.
* :mod:`sports_core.model_lists`: the models to try and the settings to try for each.
* :mod:`sports_core.model_search`: try them all fairly and pick a winner.
* :mod:`sports_core.run_models`: the command that runs every project's searches.
"""
