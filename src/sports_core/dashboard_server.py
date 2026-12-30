"""The local web server behind every dashboard.

In plain words: lets you open a dashboard in a browser on this computer, and keeps the queries,
charts and dashboards you save on it. Each dashboard's own ``serve.py`` says which folder to show and which lists
to keep.

The pages read their largest Parquet files a piece at a time (``Range: bytes=a-b``). Python's
``http.server`` ignores that and sends the whole file, so this adds single byte ranges to it (``206
Partial Content``, ``416`` for a range past the end) on a threaded server, since DuckDB makes many
small requests. A request for several ranges at once gets the whole file, which HTTP allows.

The saved lists (``/__state__``) live in one JSON file, so every server and port a page is opened on
sees the same ones, where the browser's own storage belongs to one address. ``GET /__state__``
returns ``{"id": ..., "values": {...}}``; ``PUT /__state__/<name>`` stores one value and returns the
store's id, which is made with the file. A request from another web page (an ``Origin`` other than
this server) is refused. A body that is not JSON, cannot be stored (a lone surrogate, ``NaN``,
nesting too deep) or has a negative ``Content-Length`` is a 400. A damaged store file is treated as
empty and, on the next write, moved aside as ``dashboard_state.corrupt-<time>.json`` instead of
being overwritten. A write holds a file lock (``dashboard_state.lock``) on the folder, so servers on
several ports sharing it take turns.

Every response says ``Cache-Control: no-store``. Python's server sends no caching headers, so a
browser keeps files by its own rule; a cached copy of a whole Parquet file then answered DuckDB's
range check without asking the server, and a rebuilt snapshot or page could be read stale.
"""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
import re
import tempfile
import threading
import uuid
from collections.abc import Callable, Collection, Iterator, Sequence
from datetime import UTC, datetime
from email.utils import formatdate
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, BinaryIO, Final

DEFAULT_PORT: Final[int] = 8765
RANGE_PATTERN: Final[re.Pattern[str]] = re.compile(r"bytes=(\d*)-(\d*)")
STATE_PATH: Final[str] = "/__state__"
STATE_FILE: Final[str] = "dashboard_state.json"
SAVED_LISTS: Final[frozenset[str]] = frozenset(
    {"saved-queries", "saved-charts", "saved-dashboards"}
)
"""What every dashboard's page saves; a dashboard may keep more."""
MAX_STATE_BYTES: Final[int] = 5_000_000
STATE_LOCK: Final[threading.Lock] = threading.Lock()  # one writer at a time on a threaded server
LOCK_FILE: Final[str] = "dashboard_state.lock"  # the same, across the servers sharing a folder


def storable_text(value: object) -> str:
    """``value`` as the JSON text the store keeps; ``ValueError`` if it cannot be held.

    Refuses a string that is not UTF-8 (a lone surrogate), ``NaN`` and infinities (not JSON), and
    nesting too deep for the JSON module (its ``RecursionError`` is raised as a ``ValueError``).
    """
    try:
        text = json.dumps(value, ensure_ascii=False, allow_nan=False)
        text.encode("utf-8")
    except RecursionError as error:
        raise ValueError("nested too deeply") from error
    return text


def read_state(directory: Path, *, set_aside_damaged: bool = False) -> dict[str, Any]:
    """The store as ``{"id": str | None, "values": dict}``; empty when there is no usable file.

    A file that is not valid JSON, not ``{"id": str, "values": dict}``, or holding what the store
    could not write itself (see :func:`storable_text`) reads as empty. With
    ``set_aside_damaged`` it is first moved to ``dashboard_state.corrupt-<time>.json`` (the next
    write would otherwise overwrite it).
    """
    path = directory / STATE_FILE
    try:
        stored = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(stored["id"], str) and isinstance(stored["values"], dict):
            storable_text(stored)
            return {"id": stored["id"], "values": stored["values"]}
    except FileNotFoundError:
        return {"id": None, "values": {}}
    except (ValueError, KeyError, TypeError, RecursionError):  # UnicodeDecodeError is a ValueError
        pass
    if set_aside_damaged:
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        with contextlib.suppress(FileNotFoundError):  # another server moved it aside first
            os.replace(path, directory / f"dashboard_state.corrupt-{stamp}.json")
    return {"id": None, "values": {}}


@contextlib.contextmanager
def folder_lock(directory: Path) -> Iterator[None]:
    """Hold an exclusive lock on the store's folder, so servers on other ports take turns."""
    directory.mkdir(parents=True, exist_ok=True)
    with open(directory / LOCK_FILE, "w", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def write_state_value(directory: Path, name: str, value: object) -> str:
    """Store one value (``None`` removes it) and return the store's id, made with the file."""
    with STATE_LOCK, folder_lock(directory):
        state = read_state(directory, set_aside_damaged=True)
        state["id"] = state["id"] or uuid.uuid4().hex
        if value is None:
            state["values"].pop(name, None)
        else:
            state["values"][name] = value
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=directory, suffix=".tmp", delete=False
        ) as file:
            try:
                json.dump(state, file, ensure_ascii=False, indent=1, allow_nan=False)
            except BaseException:
                file.close()
                os.unlink(file.name)  # no half-written file is left behind
                raise
        os.replace(file.name, directory / STATE_FILE)  # a reader never sees half a file
        return str(state["id"])


def byte_range(header: str, size: int) -> tuple[int, int] | None:
    """The inclusive ``(first, last)`` bytes a single-range ``Range`` header asks for.

    ``None`` when the header is not one byte range this server answers (several ranges, another
    unit, or malformed): the whole file is sent then. Raises ``ValueError`` for a range that
    starts past the end of a file of ``size`` bytes (answered with 416).
    """
    match = RANGE_PATTERN.fullmatch(header.strip())
    if match is None:
        return None
    first, last = match.groups()
    if not first and not last:
        return None
    if not first:  # the last N bytes
        length = int(last)
        if length == 0:
            raise ValueError("empty suffix range")
        return max(size - length, 0), size - 1
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    if start >= size or (last and int(last) < start):
        raise ValueError(f"range {header!r} outside {size} bytes")
    return start, end


_INVALID: Final[object] = object()  # a body that was refused (its error is already sent)


class LimitedReader:
    """The next ``remaining`` bytes of an open file, for ``copyfile``; closes the file."""

    def __init__(self, file: BinaryIO, remaining: int) -> None:
        """Read from ``file``'s current position."""
        self.file = file
        self.remaining = remaining

    def read(self, size: int = -1) -> bytes:
        """Up to ``size`` bytes, never past the range."""
        if self.remaining <= 0:
            return b""
        wanted = self.remaining if size < 0 else min(size, self.remaining)
        data = self.file.read(wanted)
        self.remaining -= len(data)
        return data

    def close(self) -> None:
        """Close the file."""
        self.file.close()


class DashboardHandler(SimpleHTTPRequestHandler):
    """Answers a dashboard's page: its files, a piece of a file, and the saved lists."""

    def __init__(
        self,
        *args: Any,
        state_dir: Path | None = None,
        state_names: Collection[str] = SAVED_LISTS,
        shown: Collection[str] | None = None,
        front_page: str | None = None,
        **kwargs: Any,
    ) -> None:
        """Set the choices before the base class handles the request.

        Args:
            *args: Passed to the base class.
            state_dir: The saved lists' folder; None keeps no lists (``/__state__`` is 404).
            state_names: The lists that may be saved.
            shown: The only files and folders of ``directory`` that may be opened; None is all.
            front_page: The file the bare address goes to; None lists the folder.
            **kwargs: Passed to the base class, ``directory`` among them.
        """
        self.state_dir = state_dir
        self.state_names = state_names
        self.shown = shown
        self.front_page = front_page
        super().__init__(*args, **kwargs)

    def do_GET(self) -> None:
        """The saved lists, or a file."""
        if self.front_page is not None and self.path == "/":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", f"/{self.front_page}")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif self.path.split("?")[0] == STATE_PATH:
            self.answer_state_get()
        else:
            super().do_GET()

    def do_PUT(self) -> None:
        """Store one value: ``PUT /__state__/<name>`` with a JSON body."""
        name = self.path.split("?")[0].removeprefix(STATE_PATH + "/")
        if not self.path.startswith(STATE_PATH + "/") or name not in self.state_names:
            self.send_error(HTTPStatus.NOT_FOUND, "No such stored value")
            return
        if self.state_dir is None or not self.same_origin():
            self.send_error(HTTPStatus.FORBIDDEN if self.state_dir else HTTPStatus.NOT_FOUND)
            return
        value = self.read_json_body()
        if value is _INVALID:
            return
        try:
            stored_id = write_state_value(self.state_dir, name, value)
        except (ValueError, RecursionError):  # nested just under the limit: the writer's encoder is
            self.send_error(HTTPStatus.BAD_REQUEST, "The body is not JSON the store can hold")
            return  # stricter than the check's, and the store is left as it was
        self.send_json({"id": stored_id})

    def answer_state_get(self) -> None:
        """``{"id", "values"}`` to a page of this server."""
        if self.state_dir is None:
            self.send_error(HTTPStatus.NOT_FOUND, "This server keeps no store")
        elif not self.same_origin():
            self.send_error(HTTPStatus.FORBIDDEN)
        else:
            self.send_json(read_state(self.state_dir))

    def same_origin(self) -> bool:
        """Whether the request comes from this server's own pages (or names no origin)."""
        origin = self.headers.get("Origin")
        return origin is None or origin == f"http://{self.headers.get('Host', '')}"

    def read_json_body(self) -> object:
        """The request's JSON body, or ``_INVALID`` once an error has been sent."""
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_error(HTTPStatus.LENGTH_REQUIRED)
            return _INVALID
        if length < 0:
            self.send_error(HTTPStatus.BAD_REQUEST, "Content-Length must not be negative")
            return _INVALID
        if length > MAX_STATE_BYTES:
            self.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            return _INVALID
        try:
            value = json.loads(self.rfile.read(length))
            storable_text(value)
        except (ValueError, RecursionError):  # not JSON, or not storable (surrogate, NaN, depth)
            self.send_error(HTTPStatus.BAD_REQUEST, "The body is not JSON the store can hold")
            return _INVALID
        return value

    def send_json(self, payload: object) -> None:
        """A 200 JSON answer."""
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self) -> None:
        """Say that byte ranges are accepted, and that nothing is to be cached."""
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self) -> BinaryIO | LimitedReader | None:  # type: ignore[override]
        """The whole file as ``http.server`` sends it, or the asked-for range of it."""
        header = self.headers.get("Range")
        path = self.translate_path(self.path)
        first = Path(path).relative_to(self.directory).parts[:1]
        if self.shown is not None and not set(self.shown).intersection(first):
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return None
        if header is None or not os.path.isfile(path):
            return super().send_head()
        try:
            file = open(path, "rb")  # noqa: SIM115 (closed by copyfile's caller)
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return None
        stat = os.fstat(file.fileno())
        try:
            asked = byte_range(header, stat.st_size)
        except ValueError:
            file.close()
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{stat.st_size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        if asked is None:
            file.close()
            return super().send_head()
        start, end = asked
        file.seek(start)
        self.send_response(HTTPStatus.PARTIAL_CONTENT)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {start}-{end}/{stat.st_size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Last-Modified", formatdate(stat.st_mtime, usegmt=True))
        self.end_headers()
        return LimitedReader(file, end - start + 1)


def serve_folder(
    folder: Path,
    usual_state_dir: Callable[[], Path],
    state_names: Collection[str] = SAVED_LISTS,
    argv: Sequence[str] | None = None,
) -> int:
    """Serve a project's dashboards until interrupted.

    Args:
        folder: The folder to show.
        usual_state_dir: Finds the saved lists' folder; asked only without ``--state-dir``, so a
            mistake in the project's settings stops nothing that does not need them.
        state_names: The lists that may be saved.
        argv: The command line, when it is not the one this program was started with.
    """
    parser = argparse.ArgumentParser(description="Serve the dashboards on this computer")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--state-dir", type=Path, help="where the saved lists live")
    arguments = parser.parse_args(argv)
    state_dir = arguments.state_dir or usual_state_dir()
    handler = partial(
        DashboardHandler,
        directory=str(folder),
        state_dir=state_dir,
        state_names=state_names,
    )
    with ThreadingHTTPServer((arguments.bind, arguments.port), handler) as server:
        print(f"Serving {folder} at http://{arguments.bind}:{arguments.port}/")
        print(f"Saved queries and charts: {state_dir / STATE_FILE}")
        with contextlib.suppress(KeyboardInterrupt):
            server.serve_forever()
    return 0
