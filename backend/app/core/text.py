def counted(n: int, one: str, many: str) -> str:
    """The number with whichever wording goes with it: "1 day", "3 days"."""
    return f"{n} {one if n == 1 else many}"
