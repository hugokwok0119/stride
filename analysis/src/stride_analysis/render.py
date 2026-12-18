"""Executes the validation notebook to HTML; the mode alone decides the output folder."""

import errno
import os
import subprocess
import sys
from pathlib import Path
from typing import Literal

from stride_analysis.data import private_dir

ROOT = Path(__file__).resolve().parents[2]
NOTEBOOK = ROOT / "notebooks" / "validation.ipynb"
RESULTS = ROOT / "results"


def render(mode: Literal["synthetic", "private"]) -> Path:
    # Resolved before running anything, so a refused private folder writes nothing.
    if mode == "synthetic":
        out = RESULTS / "validation-synthetic.html"
    elif mode == "private":
        out = private_dir() / "validation-private.html"
    else:
        raise ValueError("mode must be synthetic or private")
    command = [sys.executable, "-m", "nbconvert", "--to", "html", "--execute", "--no-input"]
    html = subprocess.run(
        [*command, "--stdout", str(NOTEBOOK)],
        env={**os.environ, "STRIDE_DATA": mode},
        stdout=subprocess.PIPE,
        text=True,
        check=True,
    ).stdout
    # Checked before writing: a warning that prints a local path must never reach a file.
    if str(Path.home()) in html or "/Users/" in html:
        raise ValueError("The rendered HTML contains a local path; nothing was written.")
    try:
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise ValueError(f"{out.name} is a symlink; nothing was written.") from error
        raise
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(html)
    return out


if __name__ == "__main__":
    print(render(sys.argv[1]))  # type: ignore[arg-type]
