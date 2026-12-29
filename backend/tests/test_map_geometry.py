"""The service-layer half of geometry/style validation. map_pins had a DB
CHECK on x/y; JSONB can't be constrained that cheaply, so these functions ARE
the guarantee and get tested on their own rather than only through HTTP."""

import pytest

from app.services.map_geometry import (
    MAX_POINTS_PER_RING,
    MAX_RINGS,
    MAX_TOTAL_POINTS,
    geometry_error,
    style_error,
)


@pytest.mark.parametrize(
    "kind,geometry",
    [
        ("pin", {"x": 0.0, "y": 1.0}),
        ("label", {"x": 0.5, "y": 0.5}),
        ("path", {"pts": [[0.1, 0.1], [0.9, 0.9]]}),
        ("region", {"rings": [[[0, 0], [1, 0], [1, 1]]]}),
        # outer ring plus a hole
        ("region", {"rings": [[[0, 0], [1, 0], [1, 1]], [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4]]]}),
        ("path", {"pts": [[0, 0], [1, 1], [0.5, 0.5]]}),
    ],
)
def test_valid_geometries(kind, geometry):
    assert geometry_error(kind, geometry) is None


@pytest.mark.parametrize(
    "kind,geometry,fragment",
    [
        # wrong shape for the kind
        ("pin", {"pts": [[0, 0], [1, 1]]}, "x and y"),
        ("region", {"pts": [[0, 0], [1, 1]]}, "rings"),
        ("path", {"rings": [[[0, 0], [1, 0], [1, 1]]]}, "pts"),
        ("label", {"x": 0.5}, "x and y"),
        # extra keys are rejected, not ignored
        ("pin", {"x": 0.5, "y": 0.5, "z": 0.5}, "x and y"),
        # not an object at all
        ("pin", [0.5, 0.5], "must be an object"),
        # out of [0,1]
        ("pin", {"x": 1.5, "y": 0.5}, "[0, 1]"),
        ("pin", {"x": -0.01, "y": 0.5}, "[0, 1]"),
        ("path", {"pts": [[0, 0], [1.2, 0.5]]}, "[0, 1]"),
        ("region", {"rings": [[[0, 0], [1, 0], [1, 9]]]}, "[0, 1]"),
        # under-minimum point counts
        ("path", {"pts": [[0.5, 0.5]]}, "at least 2"),
        ("region", {"rings": [[[0, 0], [1, 1]]]}, "at least 3"),
        # malformed rings / points
        ("region", {"rings": []}, "non-empty"),
        ("region", {"rings": [[[0, 0], [1, 0], [1, 1]], []]}, "at least 3"),
        ("region", {"rings": [[0, 0]]}, "at least 3"),
        ("path", {"pts": [[0, 0], [1, 1, 1]]}, "pair"),
        ("path", {"pts": [[0, 0], "nope"]}, "pair"),
        ("path", {"pts": [[0, 0], [None, 0.5]]}, "[0, 1]"),
        ("path", {"pts": "nope"}, "list"),
        # booleans are not coordinates, even though bool subclasses int
        ("pin", {"x": True, "y": 0.5}, "[0, 1]"),
        # unknown kind
        ("blob", {"x": 0.5, "y": 0.5}, "unknown feature kind"),
    ],
)
def test_invalid_geometries(kind, geometry, fragment):
    err = geometry_error(kind, geometry)
    assert err is not None
    assert fragment in err


@pytest.mark.parametrize(
    "kind,style",
    [
        ("pin", {}),
        ("region", {}),
        ("region", {"color": "#c94f4f", "fill": "band", "stroke": "dashed", "opacity": 0.34}),
        ("region", {"color": "#c94f4faa", "showLabel": True, "labelOffset": [0.01, -0.02]}),
        ("path", {"color": "#3b7dd8", "width": 3, "dash": True, "arrow": False}),
        ("label", {"color": "#1c1e22", "size": 16, "rotation": -12.5}),
        ("label", {"size": 180}),  # on a large image
    ],
)
def test_valid_styles(kind, style):
    assert style_error(kind, style) is None


@pytest.mark.parametrize(
    "kind,style,fragment",
    [
        ("pin", {"color": "#c94f4f"}, "no style keys"),
        ("region", {"fill": "gradient"}, "fill"),
        ("region", {"stroke": "wavy"}, "stroke"),
        ("region", {"opacity": 1.4}, "opacity"),
        ("region", {"color": "red"}, "color"),
        ("region", {"color": "#fff"}, "color"),
        ("region", {"showLabel": "yes"}, "showLabel"),
        ("region", {"labelOffset": [0.1]}, "labelOffset"),
        ("region", {"labelOffset": [2, 0]}, "labelOffset"),
        ("region", {"glow": True}, "unknown style key"),
        ("path", {"width": 0}, "width"),
        ("path", {"arrow": 1}, "arrow"),
        ("label", {"size": -2}, "size"),
        ("label", {"size": 1001}, "size"),
        ("label", {"rotation": 400}, "rotation"),
        ("label", {"fill": "band"}, "unknown style key"),
        ("region", ["band"], "must be an object"),
    ],
)
def test_invalid_styles(kind, style, fragment):
    err = style_error(kind, style)
    assert err is not None
    assert fragment in err


def _ring(n: int) -> list[list[float]]:
    return [[i / (n * 2), 0.5] for i in range(n)]


def test_ring_point_cap():
    assert geometry_error("region", {"rings": [_ring(MAX_POINTS_PER_RING)]}) is None
    err = geometry_error("region", {"rings": [_ring(MAX_POINTS_PER_RING + 1)]})
    assert err is not None and "at most" in err


def test_path_point_cap():
    assert geometry_error("path", {"pts": _ring(MAX_POINTS_PER_RING)}) is None
    err = geometry_error("path", {"pts": _ring(MAX_POINTS_PER_RING + 1)})
    assert err is not None and "at most" in err


def test_ring_count_cap():
    assert geometry_error("region", {"rings": [_ring(3)] * MAX_RINGS}) is None
    err = geometry_error("region", {"rings": [_ring(3)] * (MAX_RINGS + 1)})
    assert err is not None and "at most" in err


def test_total_point_cap_across_rings():
    """Each ring is legal on its own; together they are not."""
    rings = [_ring(9_000), _ring(9_000), _ring(9_000)]
    err = geometry_error("region", {"rings": rings})
    assert err is not None and str(MAX_TOTAL_POINTS) in err
