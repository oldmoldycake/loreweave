from typing import Annotated, TypeVar

from pydantic import FailFast

T = TypeVar("T")

# Stops at the first bad item: an answer names only one mistake.
FailFastList = Annotated[list[T], FailFast()]
