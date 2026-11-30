import time
import logging
from typing import Tuple, Dict, List, Optional
from collections import defaultdict
from fastapi import Request, HTTPException, status

from app.services.cache_service import cache_service
from app.core.config import settings

logger = logging.getLogger("datapulse.rate_limiter")

# Lua script for atomic sliding window rate-limiting in Redis
SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max_requests = tonumber(ARGV[3])

-- Remove timestamps older than current window
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)

-- Count requests in current window
local current_count = redis.call('ZCARD', key)

if current_count < max_requests then
    redis.call('ZADD', key, now, now .. ':' .. redis.call('INCR', key .. ':seq'))
    redis.call('EXPIRE', key, math.ceil(window) + 10)
    redis.call('EXPIRE', key .. ':seq', math.ceil(window) + 10)
    return {1, max_requests - current_count - 1, 0}
else
    -- Fetch oldest entry in window to calculate retry-after
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry_after = 1
    if #oldest >= 2 then
        local oldest_time = tonumber(oldest[2])
        retry_after = math.max(1, math.ceil(oldest_time + window - now))
    end
    return {0, 0, retry_after}
end
"""

class DistributedRateLimiter:
    """
    Enterprise Distributed Rate Limiter with:
    - Atomic Redis sliding-window execution via Lua script
    - Organization-scoped and Client-scoped key tracking
    - Resilient local memory sliding-window fallback when Redis is offline
    - Brute-force protection for login and sensitive API endpoints
    """

    def __init__(self):
        # Local fallback sliding window: key -> list of float timestamps
        self._local_history: Dict[str, List[float]] = defaultdict(list)
        # Login failed attempts: identifier -> list of float timestamps
        self._local_failed_logins: Dict[str, List[float]] = defaultdict(list)
        self.lockout_window_seconds = 300  # 5 minutes
        self.max_failed_logins = 5

    def check_rate_limit(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> Tuple[bool, int, int]:
        """
        Evaluates rate limit for a given key.
        Returns (is_allowed: bool, remaining_requests: int, retry_after_seconds: int).
        """
        now = time.time()

        # 1. Distributed Redis Path
        if cache_service.is_connected and cache_service._client is not None:
            try:
                redis_key = f"{settings.REDIS_KEY_PREFIX}:ratelimit:{key}"
                client = cache_service._client
                res = client.eval(
                    SLIDING_WINDOW_LUA,
                    1,
                    redis_key,
                    now,
                    window_seconds,
                    max_requests,
                )
                if res and len(res) >= 3:
                    is_allowed = bool(res[0])
                    remaining = int(res[1])
                    retry_after = int(res[2])
                    return is_allowed, remaining, retry_after
            except Exception as exc:
                logger.debug(f"Redis rate-limit eval failed for '{key}' ({exc}); using in-memory fallback")

        # 2. Resilient In-Memory Fallback Path
        timestamps = self._local_history[key]
        cutoff = now - window_seconds
        # Clean expired timestamps
        self._local_history[key] = [t for t in timestamps if t > cutoff]
        current_count = len(self._local_history[key])

        if current_count < max_requests:
            self._local_history[key].append(now)
            remaining = max(0, max_requests - current_count - 1)
            return True, remaining, 0
        else:
            oldest = self._local_history[key][0] if self._local_history[key] else cutoff
            retry_after = max(1, int(oldest + window_seconds - now))
            return False, 0, retry_after

    def check_login_rate_limit(self, identifier: str):
        """
        Checks if an account or IP is temporarily locked out due to excessive failed logins.
        Raises HTTP 429 if limit is exceeded.
        """
        now = time.time()

        # Redis-backed distributed tracking
        if cache_service.is_connected and cache_service._client is not None:
            try:
                redis_key = f"{settings.REDIS_KEY_PREFIX}:ratelimit:login:{identifier}"
                client = cache_service._client
                raw = client.get(redis_key)
                if raw is not None:
                    count = int(raw)
                    if count >= self.max_failed_logins:
                        ttl = max(1, client.ttl(redis_key))
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail=f"Too many failed login attempts. Account temporarily locked for {ttl} seconds.",
                            headers={"Retry-After": str(ttl)},
                        )
                return
            except HTTPException:
                raise
            except Exception as exc:
                logger.debug(f"Redis login rate check error ({exc}); checking local history")

        # Local fallback
        attempts = self._local_failed_logins.get(identifier, [])
        valid_attempts = [t for t in attempts if now - t < self.lockout_window_seconds]
        self._local_failed_logins[identifier] = valid_attempts

        if len(valid_attempts) >= self.max_failed_logins:
            remaining = int(self.lockout_window_seconds - (now - valid_attempts[0]))
            remaining = max(1, remaining)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many failed login attempts. Account temporarily locked for {remaining} seconds.",
                headers={"Retry-After": str(remaining)},
            )

    def record_failed_login(self, identifier: str):
        """Records a failed login attempt for brute-force mitigation."""
        now = time.time()

        # Redis-backed distributed tracking
        if cache_service.is_connected and cache_service._client is not None:
            try:
                redis_key = f"{settings.REDIS_KEY_PREFIX}:ratelimit:login:{identifier}"
                client = cache_service._client
                pipe = client.pipeline()
                pipe.incr(redis_key)
                pipe.expire(redis_key, self.lockout_window_seconds)
                pipe.execute()
            except Exception as exc:
                logger.debug(f"Redis failed login recording error ({exc})")

        # Always record in local fallback
        self._local_failed_logins[identifier].append(now)

    def clear_failed_logins(self, identifier: str):
        """Clears failed login count upon successful authentication."""
        if cache_service.is_connected and cache_service._client is not None:
            try:
                redis_key = f"{settings.REDIS_KEY_PREFIX}:ratelimit:login:{identifier}"
                cache_service._client.delete(redis_key)
            except Exception:
                pass
        self._local_failed_logins.pop(identifier, None)

rate_limiter = DistributedRateLimiter()

def rate_limit_dependency(max_requests: int = 60, window_seconds: int = 60, scope: str = "ip"):
    """
    FastAPI dependency enforcing distributed rate limiting on protected endpoints.
    """
    def dependency(request: Request):
        if scope == "ip":
            client_ip = request.client.host if request.client else "unknown"
            key = f"ip:{client_ip}:{request.url.path}"
        else:
            key = f"endpoint:{request.url.path}"

        allowed, remaining, retry_after = rate_limiter.check_rate_limit(
            key=key,
            max_requests=max_requests,
            window_seconds=window_seconds,
        )

        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded. Try again in {retry_after} seconds.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(max_requests),
                    "X-RateLimit-Remaining": str(remaining),
                    "X-RateLimit-Reset": str(retry_after),
                },
            )

    return dependency
