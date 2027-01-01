"""Per-key token bucket: by address for the unauthenticated public API surface,
by account for invitation emails.

Single-process, in-memory: correct for the compose/Helm single-backend
deployments this protects. If the backend ever scales horizontally, each
replica enforces its own bucket — still a meaningful cap, documented here
rather than reaching for Redis prematurely (YAGNI). The credential-endpoint
bucket (_AUTH_LIMITED_PATHS in app/main.py) shares this same
per-replica property: a horizontally scaled deployment effectively allows
`replicas × burst` attempts before every replica's bucket is drained, not
the configured burst total. So do invitation emails.

Bucket eviction: `_buckets` is a plain dict, and Python dicts preserve
insertion order. Every touch of a key pops and reinserts it, which moves it
to the end — so iteration order is recency order, oldest-touched first, like
a manual OrderedDict/LRU. When a *brand-new* key arrives we sweep from the
front, dropping entries idle long enough to be back at full capacity however
empty they were. Forgetting those changes nothing; any sooner and the key would
get a full bucket early. A key can be created, evicted, and later recreated any
number of times over the limiter's lifetime (nothing stops a pruned IP from
coming back) — but each eviction is paid for by the brand-new-key call that
triggered it, so the sweep costs O(1) amortized work per `allow()` call, not
a periodic full-table scan.
"""

import ipaddress
import threading
import time

from fastapi import Request


def client_key(request: Request, trusted_proxies: int) -> str:
    """The address to rate-limit this request by, chosen so that the caller
    can't pick a new one for every request.

    Each proxy appends the address it was called from to X-Forwarded-For, so
    only the last `trusted_proxies` entries are ours; everything before them is
    whatever the caller sent. The header is ignored altogether when the app is
    called from a public address, because that is a visitor and not our proxy."""
    peer = request.client.host if request.client else "unknown"
    ip = _parse_ip(peer)
    if trusted_proxies > 0 and ip is not None and not ip.is_global:
        entries = ",".join(request.headers.getlist("x-forwarded-for")).split(",")
        hops = [entry.strip() for entry in entries if entry.strip()]
        if hops:
            peer = hops[-min(trusted_proxies, len(hops))]
            ip = _parse_ip(peer)
    if ip is None:
        return peer
    if ip.version == 6:
        # One customer usually gets a whole /64, so its addresses are free.
        return str(ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)


def _parse_ip(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """Accepts `1.2.3.4:5678` and `[::1]:5678` too: some proxies include the
    caller's port, which changes with every connection."""
    if host.startswith("["):
        host = host[1:].partition("]")[0]
    elif host.count(":") == 1:
        host = host.partition(":")[0]
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return None
    return getattr(ip, "ipv4_mapped", None) or ip


class TokenBucketLimiter:
    def __init__(self, capacity: int, refill_per_sec: float) -> None:
        self.capacity = capacity
        self.refill_per_sec = refill_per_sec
        self._buckets: dict[str, tuple[float, float]] = {}  # key -> (tokens, stamp)
        self._lock = threading.Lock()

    def allow(self, key: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        with self._lock:
            bucket = self._buckets.pop(key, None)
            if bucket is None:
                # Brand-new key: piggyback the stale-entry sweep here so
                # the table stays bounded without ever scanning it whole.
                self._evict_stale(now)
                tokens, stamp = float(self.capacity), now
            else:
                tokens, stamp = bucket
            tokens = min(self.capacity, tokens + (now - stamp) * self.refill_per_sec)
            allowed = tokens >= 1.0
            if allowed:
                tokens -= 1.0
            self._buckets[key] = (tokens, now)  # (re)insert at the end
            return allowed

    def _evict_stale(self, now: float) -> None:
        while self._buckets:
            oldest_key = next(iter(self._buckets))
            _, stamp = self._buckets[oldest_key]
            if (now - stamp) * self.refill_per_sec < self.capacity:
                break
            del self._buckets[oldest_key]
