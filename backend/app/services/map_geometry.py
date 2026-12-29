"""Pure map-feature vocabulary and geometry/style validation over plain dicts.

Imported by BOTH app/schemas/world_map.py (the Pydantic boundary) and
app/services/world_maps.py (the service-layer check), so the two validation
sites the spec requires share one implementation. No ORM, no PIL, no Pydantic
— same posture as app/services/dates.py."""

import re

FEATURE_KINDS: tuple[str, ...] = ("pin", "region", "path", "label")
FILL_MODES: tuple[str, ...] = ("band", "flat", "none")
STROKE_MODES: tuple[str, ...] = ("solid", "dashed")

# Derived render/paint order — never stored. Regions sit at the back and pins
# on top so pins stay clickable (spec section 1, Z-order).
KIND_Z_ORDER: dict[str, int] = {"region": 0, "path": 1, "label": 2, "pin": 3}

MIN_PATH_POINTS = 2
MIN_RING_POINTS = 3

# Upper bounds. JSONB cannot carry a CHECK, and one feature row is now what a
# whole table of map_pins used to be — an uncapped ring is a single cell every
# list, every public fetch and every create round-trip has to read back.
# Hand-drawn regions run to hundreds of points; these are ceilings, not targets.
MAX_POINTS_PER_RING = 10_000
MAX_RINGS = 100
MAX_TOTAL_POINTS = 20_000

_HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")

# Per-kind allowlist of style keys -> value checker name. Unknown keys are
# rejected, so a typo'd style never silently does nothing. Pin styling is
# deliberately empty: a pin's colour still derives from its entity's type.
_STYLE_SCHEMA: dict[str, dict[str, str]] = {
    "region": {
        "color": "color",
        "fill": "fill",
        "stroke": "stroke",
        "opacity": "unit",
        "showLabel": "bool",
        "labelOffset": "offset",
    },
    "path": {"color": "color", "width": "positive", "dash": "bool", "arrow": "bool"},
    "label": {"color": "color", "size": "text_size", "rotation": "degrees"},
    "pin": {},
}


def _is_number(value: object) -> bool:
    # bool subclasses int; True is not a coordinate.
    return isinstance(value, int | float) and not isinstance(value, bool)


def _is_coord(value: object) -> bool:
    return _is_number(value) and 0 <= value <= 1


def _points_error(pts: object, minimum: int, label: str) -> str | None:
    if not isinstance(pts, list):
        return f"{label} must be a list of [x, y] pairs"
    if len(pts) < minimum:
        return f"{label} needs at least {minimum} points"
    if len(pts) > MAX_POINTS_PER_RING:
        return f"{label} takes at most {MAX_POINTS_PER_RING} points"
    for index, point in enumerate(pts):
        if not isinstance(point, list | tuple) or len(point) != 2:
            return f"{label}[{index}] must be an [x, y] pair"
        for value in point:
            if not _is_coord(value):
                return f"{label}[{index}] coordinates must be numbers in [0, 1]"
    return None


def geometry_error(kind: str, geometry: object) -> str | None:
    """None when `geometry` is a valid shape for `kind`; else the 422 detail.

    Bounds ([0,1]) live here because map_features stores coordinates inside
    JSONB, where the DB CHECK map_pins had is not available."""
    if not isinstance(geometry, dict):
        return "geometry must be an object"
    if kind in ("pin", "label"):
        if set(geometry) != {"x", "y"}:
            return f"a {kind} geometry needs exactly x and y"
        for axis in ("x", "y"):
            if not _is_coord(geometry[axis]):
                return f"{axis} must be a number in [0, 1]"
        return None
    if kind == "path":
        if set(geometry) != {"pts"}:
            return "a path geometry needs exactly pts"
        return _points_error(geometry["pts"], MIN_PATH_POINTS, "pts")
    if kind == "region":
        if set(geometry) != {"rings"}:
            return "a region geometry needs exactly rings"
        rings = geometry["rings"]
        if not isinstance(rings, list) or not rings:
            return "rings must be a non-empty list"
        if len(rings) > MAX_RINGS:
            return f"a region takes at most {MAX_RINGS} rings"
        # Outer ring first; every later ring is a hole and obeys the same rule.
        total = 0
        for index, ring in enumerate(rings):
            err = _points_error(ring, MIN_RING_POINTS, f"rings[{index}]")
            if err is not None:
                return err
            total += len(ring)
        if total > MAX_TOTAL_POINTS:
            return f"a region takes at most {MAX_TOTAL_POINTS} points across all rings"
        return None
    return f"unknown feature kind {kind!r}"


def _style_value_error(key: str, checker: str, value: object) -> str | None:
    if checker == "color":
        if not isinstance(value, str) or not _HEX_COLOR.match(value):
            return f"{key} must be a #rrggbb or #rrggbbaa colour"
    elif checker == "fill":
        if value not in FILL_MODES:
            return f"fill must be one of {', '.join(FILL_MODES)}"
    elif checker == "stroke":
        if value not in STROKE_MODES:
            return f"stroke must be one of {', '.join(STROKE_MODES)}"
    elif checker == "unit":
        if not _is_number(value) or not 0 <= value <= 1:
            return f"{key} must be a number in [0, 1]"
    elif checker == "bool":
        if not isinstance(value, bool):
            return f"{key} must be true or false"
    elif checker == "positive":
        if not _is_number(value) or not 0 < value <= 100:
            return f"{key} must be a number in (0, 100]"
    elif checker == "text_size":
        # In pixels of the map's image, which can be thousands wide.
        if not _is_number(value) or not 0 < value <= 1000:
            return f"{key} must be a number in (0, 1000]"
    elif checker == "degrees":
        if not _is_number(value) or not -360 <= value <= 360:
            return f"{key} must be a number of degrees in [-360, 360]"
    # Collapsed rather than nested like the branches above: as the last arm it
    # has no trailing elif to shield it from ruff's SIM102.
    elif checker == "offset" and (
        not isinstance(value, list | tuple)
        or len(value) != 2
        or not all(_is_number(v) and -1 <= v <= 1 for v in value)
    ):
        return f"{key} must be a [dx, dy] pair in [-1, 1] normalized units"
    return None


def style_error(kind: str, style: object) -> str | None:
    """None when every key in `style` is allowed for `kind` and well-typed."""
    if not isinstance(style, dict):
        return "style must be an object"
    allowed = _STYLE_SCHEMA.get(kind)
    if allowed is None:
        return f"unknown feature kind {kind!r}"
    if not allowed and style:
        return f"a {kind} takes no style keys"
    for key, value in style.items():
        checker = allowed.get(key)
        if checker is None:
            return f"unknown style key {key!r} for {kind}"
        err = _style_value_error(key, checker, value)
        if err is not None:
            return err
    return None
