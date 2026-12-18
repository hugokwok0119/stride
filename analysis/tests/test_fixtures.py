import json
import math

from stride_analysis.fixtures import FIXTURE, build


def assert_close(actual: object, expected: object, path: str = "") -> None:
    if isinstance(expected, dict):
        assert isinstance(actual, dict) and actual.keys() == expected.keys(), path
        for key in expected:
            assert_close(actual[key], expected[key], f"{path}.{key}")
    elif isinstance(expected, list):
        assert isinstance(actual, list) and len(actual) == len(expected), path
        for i, (a, e) in enumerate(zip(actual, expected, strict=True)):
            assert_close(a, e, f"{path}[{i}]")
    elif isinstance(expected, float):
        assert isinstance(actual, int | float) and math.isclose(actual, expected, abs_tol=1e-12), (
            path
        )
    else:
        assert actual == expected, path


def test_committed_fixture_is_current() -> None:
    assert_close(json.loads(FIXTURE.read_text()), build())
