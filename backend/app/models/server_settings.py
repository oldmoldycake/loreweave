from sqlalchemy import CheckConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ServerSettings(Base):
    """What admins can change while the server runs, in a single row. No row
    yet means the defaults."""

    __tablename__ = "server_settings"
    __table_args__ = (CheckConstraint("id = 1", name="single_row"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False, default=1)
    open_signup: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
