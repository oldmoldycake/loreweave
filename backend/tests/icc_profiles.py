"""Small ICC version 2 colour profiles, built here so that no profile file has to
be shipped with the tests."""

import struct


def _fixed(value: float) -> bytes:
    return struct.pack(">i", round(value * 65536))


def _xyz(x: float, y: float, z: float) -> bytes:
    return b"XYZ \0\0\0\0" + _fixed(x) + _fixed(y) + _fixed(z)


def _srgb_curve() -> bytes:
    points = (i / 1023 for i in range(1024))
    linear = (v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in points)
    return b"curv\0\0\0\0" + struct.pack(">I1024H", 1024, *(round(v * 65535) for v in linear))


def _profile(device_class: bytes, space: bytes, tags: dict[bytes, bytes]) -> bytes:
    name = b"test\0"
    tags = {
        b"desc": b"desc\0\0\0\0" + struct.pack(">I", len(name)) + name + bytes(78),
        b"cprt": b"text\0\0\0\0none\0",
        b"wtpt": _xyz(0.9642, 1, 0.8249),
        **tags,
    }
    table, body = struct.pack(">I", len(tags)), b""
    start = 128 + 4 + 12 * len(tags)
    for signature, data in tags.items():
        table += signature + struct.pack(">II", start + len(body), len(data))
        body += data + bytes(-len(data) % 4)
    header = (
        struct.pack(">I4sI", start + len(body), b"", 0x02100000)
        + device_class
        + space
        + b"XYZ "
        + bytes(12)
        + b"acsp"
        + bytes(28)
        + _fixed(0.9642)
        + _fixed(1)
        + _fixed(0.8249)
    )
    return header.ljust(128, b"\0") + table + body


def _matrix(red, green, blue, curve: bytes | None = None) -> bytes:
    curve = curve or _srgb_curve()
    return _profile(
        b"mntr",
        b"RGB ",
        {
            b"rXYZ": _xyz(*red),
            b"gXYZ": _xyz(*green),
            b"bXYZ": _xyz(*blue),
            b"rTRC": curve,
            b"gTRC": curve,
            b"bTRC": curve,
        },
    )


def display_p3() -> bytes:
    return _matrix(
        (0.51512, 0.24120, -0.00105),
        (0.29198, 0.69225, 0.04189),
        (0.15710, 0.06657, 0.78407),
    )


def srgb() -> bytes:
    return _matrix(
        (0.43607, 0.22249, 0.01392),
        (0.38515, 0.71687, 0.09710),
        (0.14307, 0.06061, 0.71417),
    )


def adobe_rgb() -> bytes:
    """Adobe RGB (1998): wider greens than sRGB, and a plain 2.2 gamma."""
    return _matrix(
        (0.60974, 0.31111, 0.01947),
        (0.20528, 0.62567, 0.06087),
        (0.14919, 0.06322, 0.74457),
        curve=b"curv\0\0\0\0" + struct.pack(">IH", 1, 563),  # 563/256
    )


def linear_gray() -> bytes:
    """Gray whose numbers are light intensities: its 128 is sRGB's 188."""
    return _profile(b"mntr", b"GRAY", {b"kTRC": b"curv\0\0\0\0" + struct.pack(">I", 0)})


def cmyk() -> bytes:
    """Ink to colour as a two-point table: each of C, M and Y takes its light
    away, K takes all three. Cyan ink alone comes out near (0, 255, 255)."""
    table = b""
    for i in range(16):
        c, m, y, k = (i >> 3 & 1, i >> 2 & 1, i >> 1 & 1, i & 1)
        red, green, blue = ((1 - ink) * (1 - k) for ink in (c, m, y))
        x = 0.43607 * red + 0.38515 * green + 0.14307 * blue
        y_ = 0.22249 * red + 0.71687 * green + 0.06061 * blue
        z = 0.01392 * red + 0.09710 * green + 0.71417 * blue
        # 0x8000 is 1.0 in the XYZ encoding of these tables.
        table += struct.pack(">3H", *(round(v * 0x8000) for v in (x, y_, z)))
    identity = b"".join(_fixed(v) for v in (1, 0, 0, 0, 1, 0, 0, 0, 1))
    ramp = struct.pack(">2H", 0, 0xFFFF)
    lut = (
        b"mft2\0\0\0\0"
        + bytes([4, 3, 2, 0])
        + identity
        + struct.pack(">HH", 2, 2)
        + ramp * 4
        + table
        + ramp * 3
    )
    return _profile(b"prtr", b"CMYK", {b"A2B0": lut, b"A2B1": lut})


def with_tag(profile: bytes, signature: bytes, data: bytes) -> bytes:
    """`profile` with one more tag."""
    count = struct.unpack_from(">I", profile, 128)[0]
    end = 132 + 12 * count
    table = b"".join(
        profile[at : at + 4]
        + struct.pack(">I", struct.unpack_from(">I", profile, at + 4)[0] + 12)
        + profile[at + 8 : at + 12]
        for at in range(132, end, 12)
    )
    table += signature + struct.pack(">II", len(profile) + 12, len(data))
    body = profile[end:] + data
    size = 132 + len(table) + len(body)
    return struct.pack(">I", size) + profile[4:128] + struct.pack(">I", count + 1) + table + body


def stages(count: int) -> bytes:
    """A floating-point pipeline of `count` stages that are all the same bytes."""
    identity = (1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)
    stage = b"matf\0\0\0\0" + struct.pack(">HH12f", 3, 3, *identity)
    at = 16 + 8 * count
    return (
        b"mpet\0\0\0\0"
        + struct.pack(">HHI", 3, 3, count)
        + struct.pack(">II", at, len(stage)) * count
        + stage
    )


def zeroed_colorants() -> bytes:
    """Parses, but every colour comes out black."""
    return _matrix((0, 0, 0), (0, 0, 0), (0, 0, 0))


def renamed_tag(profile: bytes, old: bytes, new: bytes) -> bytes:
    at = profile.index(old, 132)
    return profile[:at] + new + profile[at + 4 :]


def with_color_space(profile: bytes, space: bytes) -> bytes:
    return profile[:16] + space + profile[20:]


def huge_table() -> bytes:
    """A few hundred bytes of table whose grid declares hundreds of megabytes."""
    identity = b"".join(_fixed(v) for v in (1, 0, 0, 0, 1, 0, 0, 0, 1))
    ramps = bytes(range(256)) * 3
    lut = b"mft1\0\0\0\0" + bytes([3, 15, 255, 0]) + identity + ramps
    return with_tag(display_p3(), b"A2B0", lut)
