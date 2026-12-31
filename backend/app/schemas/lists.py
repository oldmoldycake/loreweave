from typing import Annotated, TypeVar

from pydantic import FailFast

T = TypeVar("T")

# Stops at the first bad item. Pydantic otherwise collects an error for every
# one, which for a long list takes many times the memory of the request.
FailFastList = Annotated[list[T], FailFast()]
