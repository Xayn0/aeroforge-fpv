"""The JSON files exported for the frontend must match the current backend.

If this fails after changing the catalog or the physics, regenerate them with
``python -m scripts.export_frontend_data`` (run from ``backend/``) and commit the result.
"""

from __future__ import annotations

import json

import numpy as np
import pytest

from scripts.export_frontend_data import CATALOG_PATH, REFERENCE_PATH, build_catalog, build_reference

pytestmark = pytest.mark.skipif(not CATALOG_PATH.parent.parent.is_dir(), reason="frontend sources not present")

HINT = "out of date: run `python -m scripts.export_frontend_data` in backend/"


def _close(a, b, path="root"):
    """Recursive equality with a small tolerance for floats (solver output differs in the last bits per platform)."""
    if isinstance(a, dict):
        assert isinstance(b, dict) and a.keys() == b.keys(), f"{path}: keys differ"
        for k in a:
            _close(a[k], b[k], f"{path}.{k}")
    elif isinstance(a, list):
        assert isinstance(b, list) and len(a) == len(b), f"{path}: length differs"
        for i, (x, y) in enumerate(zip(a, b, strict=True)):
            _close(x, y, f"{path}[{i}]")
    elif isinstance(a, float) or isinstance(b, float):
        assert np.isclose(a, b, rtol=1e-6, atol=1e-5), f"{path}: {a} != {b}"
    else:
        assert a == b, f"{path}: {a!r} != {b!r}"


def test_frontend_catalog_is_current():
    on_disk = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    assert on_disk == json.loads(json.dumps(build_catalog())), f"{CATALOG_PATH.name} {HINT}"


def test_parity_reference_is_current():
    on_disk = json.loads(REFERENCE_PATH.read_text(encoding="utf-8"))
    _close(json.loads(json.dumps(build_reference())), on_disk)
