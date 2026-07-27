"""Pure map-feature vocabulary and geometry/style validation over plain dicts.

Imported by BOTH app/schemas/world_map.py (the Pydantic boundary) and
app/services/world_maps.py (the service-layer check), so the two validation
sites the spec requires share one implementation. No ORM, no PIL, no Pydantic
— same posture as app/services/dates.py."""

FEATURE_KINDS: tuple[str, ...] = ("pin", "region", "path", "label")
FILL_MODES: tuple[str, ...] = ("band", "flat", "none")
STROKE_MODES: tuple[str, ...] = ("solid", "dashed")

# Derived render/paint order — never stored. Regions sit at the back and pins
# on top so pins stay clickable (spec section 1, Z-order).
KIND_Z_ORDER: dict[str, int] = {"region": 0, "path": 1, "label": 2, "pin": 3}

MIN_PATH_POINTS = 2
MIN_RING_POINTS = 3
