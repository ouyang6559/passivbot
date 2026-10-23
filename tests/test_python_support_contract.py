import ast
import re
from pathlib import Path

import yaml
from packaging.specifiers import SpecifierSet
from packaging.version import Version

ROOT = Path(__file__).resolve().parents[1]


def test_setup_python_requires_matches_supported_versions():
    setup_path = ROOT / "setup.py"
    tree = ast.parse(setup_path.read_text(encoding="utf-8"))
    setup_call = next(
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "setup"
    )
    python_requires = next(
        keyword.value.value
        for keyword in setup_call.keywords
        if keyword.arg == "python_requires"
        and isinstance(keyword.value, ast.Constant)
    )
    supported = SpecifierSet(python_requires)

    assert Version("3.11") not in supported
    assert Version("3.12") in supported
    assert Version("3.12.99") in supported
    assert Version("3.13") not in supported
    assert Version("3.14") not in supported
    assert Version("3.15") not in supported


def test_ci_uses_the_single_project_python_pin():
    assert (ROOT / ".python-version").read_text().strip() == "3.12"
    workflow = yaml.safe_load((ROOT / ".github/workflows/main.yml").read_text())
    job = workflow["jobs"]["python"]
    assert "strategy" not in job
    python_step = next(step for step in job["steps"] if step.get("uses", "").startswith("actions/setup-python@"))
    assert python_step["with"]["python-version-file"] == ".python-version"
    assert "python-version" not in python_step["with"]


def test_container_interpreters_match_the_project_python_pin():
    selected = (ROOT / ".python-version").read_text().strip()
    for name in ("Dockerfile", "Dockerfile_live"):
        versions = re.findall(r"^FROM python:(\d+\.\d+)[-.]", (ROOT / name).read_text(), re.MULTILINE)
        assert versions and all(version == selected for version in versions), name
