"""The Pydantic-boundary half of feature validation — no DB, no HTTP. The
service-layer twin lives in tests/test_map_geometry.py; both exist because
map_features stores coordinates in JSONB, where map_pins' 0<=x,y<=1 CHECK
cannot follow."""

import uuid

import pytest
from pydantic import ValidationError

from app.schemas.world_map import (
    MapFeatureCreate,
    MapFeatureGroupCreate,
    MapFeatureGroupUpdate,
    MapFeatureUpdate,
)


def test_create_defaults_are_empty_style_and_no_anchor_beyond_label():
    feature = MapFeatureCreate(kind="pin", geometry={"x": 0.2, "y": 0.4}, label="Lair")
    assert feature.style == {}
    assert feature.sort_order == 0
    assert feature.hidden_from_public is False
    assert feature.group_id is None


def test_create_accepts_every_kind():
    entity_id = uuid.uuid4()
    assert (
        MapFeatureCreate(
            kind="region",
            geometry={"rings": [[[0, 0], [1, 0], [1, 1]]]},
            entity_id=entity_id,
            style={"fill": "flat", "opacity": 0.3},
        ).entity_id
        == entity_id
    )
    assert (
        MapFeatureCreate(kind="path", geometry={"pts": [[0, 0], [1, 1]]}, label="Salt Road").kind
        == "path"
    )
    assert (
        MapFeatureCreate(kind="label", geometry={"x": 0.5, "y": 0.5}, label="Here").label == "Here"
    )


@pytest.mark.parametrize(
    "payload,fragment",
    [
        # geometry shape must match kind
        (
            {"kind": "pin", "geometry": {"rings": [[[0, 0], [1, 0], [1, 1]]]}, "label": "x"},
            "x and y",
        ),
        ({"kind": "region", "geometry": {"x": 0.5, "y": 0.5}, "label": "x"}, "rings"),
        # coordinate bounds — the DB no longer enforces these
        ({"kind": "pin", "geometry": {"x": 1.5, "y": 0.5}, "label": "x"}, "[0, 1]"),
        ({"kind": "path", "geometry": {"pts": [[0, 0], [0, -0.2]]}, "label": "x"}, "[0, 1]"),
        # minimum point counts
        ({"kind": "path", "geometry": {"pts": [[0, 0]]}, "label": "x"}, "at least 2"),
        ({"kind": "region", "geometry": {"rings": [[[0, 0], [1, 1]]]}, "label": "x"}, "at least 3"),
        # style keys are allowlisted per kind
        (
            {
                "kind": "pin",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "x",
                "style": {"color": "#c94f4f"},
            },
            "no style keys",
        ),
        (
            {
                "kind": "region",
                "geometry": {"rings": [[[0, 0], [1, 0], [1, 1]]]},
                "label": "x",
                "style": {"fill": "gradient"},
            },
            "fill",
        ),
        # the anchor rule, mirroring the DB CHECK
        ({"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}}, "entity, a target map, or a label"),
        # a label feature is nothing without its text
        (
            {"kind": "label", "geometry": {"x": 0.5, "y": 0.5}, "entity_id": str(uuid.uuid4())},
            "a label feature needs text",
        ),
        # unknown kind
        ({"kind": "blob", "geometry": {"x": 0.5, "y": 0.5}, "label": "x"}, None),
        # empty label string is a schema violation, not an anchorless feature
        ({"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": ""}, None),
    ],
)
def test_create_rejections(payload, fragment):
    with pytest.raises(ValidationError) as exc:
        MapFeatureCreate(**payload)
    if fragment is not None:
        assert fragment in str(exc.value)


def test_update_explicit_null_convention():
    # anchors and group accept explicit null (clearing a link)
    cleared = MapFeatureUpdate(entity_id=None, target_map_id=None, label=None, group_id=None)
    dumped = cleared.model_dump(exclude_unset=True)
    assert dumped == {"entity_id": None, "target_map_id": None, "label": None, "group_id": None}
    # everything else rejects it
    for field in ("geometry", "style", "sort_order", "hidden_from_public"):
        with pytest.raises(ValidationError):
            MapFeatureUpdate(**{field: None})


def test_update_validates_style_but_defers_geometry_shape_to_the_route():
    """kind is immutable and absent here, so the shape-vs-kind check cannot
    happen at the boundary — the route re-checks against the STORED kind.
    Structure is still enforced: geometry must at least be an object."""
    assert MapFeatureUpdate(geometry={"x": 0.5, "y": 0.5}).geometry == {"x": 0.5, "y": 0.5}
    with pytest.raises(ValidationError):
        MapFeatureUpdate(geometry=[0.5, 0.5])


def test_group_schemas():
    group = MapFeatureGroupCreate(name="Political", color="#c94f4f")
    assert group.fill == "band"
    assert group.hidden_from_public is False
    assert MapFeatureGroupCreate(name="Trade", color="#c94f4faa").color == "#c94f4faa"
    with pytest.raises(ValidationError):
        MapFeatureGroupCreate(name="Bad", color="red")
    with pytest.raises(ValidationError):
        MapFeatureGroupCreate(name="Bad", fill="gradient")
    with pytest.raises(ValidationError):
        MapFeatureGroupCreate(name="")
    # color accepts explicit null (back to the neutral token); name does not
    assert MapFeatureGroupUpdate(color=None).model_dump(exclude_unset=True) == {"color": None}
    with pytest.raises(ValidationError):
        MapFeatureGroupUpdate(name=None)
