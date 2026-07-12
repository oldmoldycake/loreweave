from structlog.testing import capture_logs

from app.core.config import Settings
from app.main import warn_if_insecure_config


def test_warns_when_oidc_enabled_with_dev_secret() -> None:
    with capture_logs() as logs:
        assert warn_if_insecure_config(Settings(oidc_enabled=True)) is True
    assert any(e["event"] == "secret_key_is_dev_default" for e in logs)


def test_silent_when_oidc_off_or_secret_rotated() -> None:
    with capture_logs() as logs:
        assert warn_if_insecure_config(Settings(oidc_enabled=False)) is False
        assert (
            warn_if_insecure_config(
                Settings(oidc_enabled=True, secret_key="x" * 32)
            )
            is False
        )
    assert logs == []
