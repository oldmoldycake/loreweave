import re


def slugify_key(text: str, fallback: str) -> str:
    """Lowercase; non-alphanumerics collapse to '-'. Shared by world slugs,
    entity-type keys, relationship-type keys and field keys."""
    key = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return key or fallback
