import time
from collections import defaultdict, deque
from threading import Lock
from typing import Optional

from app.core.config import get_settings
from app.core.exceptions import RateLimitError


class RateLimiter:
    """
    Redis-backed sliding window rate limiter with automatic thread-safe
    in-memory fallback for local development and tests.
    """

    def __init__(self) -> None:
        self._memory_buckets: dict[str, deque[float]] = defaultdict(deque)
        self._replay_nonces: dict[str, float] = {}
        self._lock = Lock()
        self._redis = None
        self._redis_checked = False

    def _get_redis(self):
        if self._redis_checked:
            return self._redis
        self._redis_checked = True
        try:
            import redis

            settings = get_settings()
            client = redis.Redis.from_url(
                settings.redis_url,
                decode_responses=True,
                socket_timeout=0.3,
                socket_connect_timeout=0.2,
            )
            client.ping()
            self._redis = client
        except Exception:
            self._redis = None
        return self._redis

    def check_rate_limit(self, key: str, max_requests: int, window_seconds: int = 60) -> None:
        redis_client = self._get_redis()
        if redis_client is not None:
            try:
                now = time.time()
                window_key = f"rl:{key}"
                pipe = redis_client.pipeline()
                pipe.zremrangebyscore(window_key, 0, now - window_seconds)
                pipe.zadd(window_key, {f"{now}:{time.monotonic_ns()}": now})
                pipe.zcard(window_key)
                pipe.expire(window_key, window_seconds + 5)
                _, _, count, _ = pipe.execute()
                if int(count) > max_requests:
                    raise RateLimitError(
                        f"Rate limit exceeded. Maximum {max_requests} requests per {window_seconds}s."
                    )
                return
            except RateLimitError:
                raise
            except Exception:
                pass

        with self._lock:
            now = time.time()
            cutoff = now - window_seconds
            if len(self._memory_buckets) > 1000:
                stale_keys = [
                    k for k, dq in self._memory_buckets.items() if not dq or dq[-1] < cutoff
                ]
                for stale_key in stale_keys:
                    del self._memory_buckets[stale_key]
            bucket = self._memory_buckets[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                raise RateLimitError(
                    f"Rate limit exceeded. Maximum {max_requests} requests per {window_seconds}s."
                )
            bucket.append(now)

    def check_and_store_nonce(self, scope: str, nonce: str, ttl_seconds: int = 300) -> bool:
        """Returns True if nonce is fresh, False if replayed."""
        redis_client = self._get_redis()
        full_key = f"nonce:{scope}:{nonce}"
        if redis_client is not None:
            try:
                was_set = redis_client.set(full_key, "1", ex=ttl_seconds, nx=True)
                return bool(was_set)
            except Exception:
                pass

        with self._lock:
            now = time.time()
            # Prune expired entries opportunistically
            expired = [k for k, exp in self._replay_nonces.items() if exp <= now]
            for k in expired:
                del self._replay_nonces[k]
            if full_key in self._replay_nonces:
                return False
            self._replay_nonces[full_key] = now + ttl_seconds
            return True

    def reset_for_tests(self) -> None:
        with self._lock:
            self._memory_buckets.clear()
            self._replay_nonces.clear()
            self._redis = None
            self._redis_checked = True


rate_limiter = RateLimiter()
