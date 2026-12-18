import json
import subprocess
from pathlib import Path

import nbformat
import pytest

from stride_analysis import render as render_module
from stride_analysis.render import NOTEBOOK, render
from stride_analysis.simulate import synthetic_export

REPO = Path(__file__).resolve().parents[2]


def repo_state() -> str:
    command = ["git", "status", "--porcelain", "--ignored"]
    return subprocess.run(command, cwd=REPO, capture_output=True, text=True, check=True).stdout


def test_notebook_is_stored_without_outputs() -> None:
    notebook = json.loads(NOTEBOOK.read_text())
    code = [cell for cell in notebook["cells"] if cell["cell_type"] == "code"]
    assert code
    assert all(cell["outputs"] == [] and cell["execution_count"] is None for cell in code)


def test_synthetic_render_runs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(render_module, "RESULTS", tmp_path)
    html = render("synthetic").read_text()
    assert html.count('src="data:image/png') == 7
    assert html.count("Synthetic") >= 8  # the title and every figure title


def test_private_render_never_writes_in_the_repo(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "activities.json").write_text(json.dumps(synthetic_export()))
    monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(tmp_path))
    before = repo_state()
    out = render("private")
    assert repo_state() == before
    assert out == tmp_path.resolve() / "validation-private.html"
    assert out.stat().st_mode & 0o777 == 0o600
    assert "Synthetic: " not in out.read_text()  # only the simulation says Synthetic


def test_private_render_refuses_a_link_into_the_repo(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "link").symlink_to(REPO / "analysis")
    monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(tmp_path / "link"))
    before = repo_state()
    with pytest.raises(ValueError, match="git repository"):
        render("private")
    assert repo_state() == before


def test_home_path_in_html_fails_the_render(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    notebook = nbformat.v4.new_notebook()
    notebook.cells = [nbformat.v4.new_code_cell("from pathlib import Path\nprint(Path.home())")]
    path = tmp_path / "leak.ipynb"
    nbformat.write(notebook, path)
    out = tmp_path / "out"
    out.mkdir()
    monkeypatch.setattr(render_module, "NOTEBOOK", path)
    monkeypatch.setattr(render_module, "RESULTS", out)
    with pytest.raises(ValueError, match="local path"):
        render("synthetic")
    assert list(out.iterdir()) == []


def test_private_render_refuses_a_file_link_into_the_repo(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    notebook = nbformat.v4.new_notebook()
    notebook.cells = [nbformat.v4.new_code_cell("print('ok')")]
    nbformat.write(notebook, tmp_path / "tiny.ipynb")
    monkeypatch.setattr(render_module, "NOTEBOOK", tmp_path / "tiny.ipynb")
    folder = tmp_path / "private"
    folder.mkdir()
    target = REPO / "analysis" / "results" / "link-target.html"
    (folder / "validation-private.html").symlink_to(target)
    monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(folder))
    before = repo_state()
    with pytest.raises(ValueError, match="validation-private.html is a symlink"):
        render("private")
    assert not target.exists()
    assert repo_state() == before
