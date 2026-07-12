from app.services.slugs import slugify_key


def test_slugify_key_normalizes() -> None:
    assert slugify_key("The Shire!", "x") == "the-shire"
    assert slugify_key("  Ærø  ", "x") == "r"  # non-ascii folds away
    assert slugify_key("!!!", "field") == "field"  # fallback
