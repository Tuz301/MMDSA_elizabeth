"""The shared cache. It holds rate-limit counts and nothing else."""

from __future__ import annotations

import logging

from django.core.cache.backends.redis import RedisCache
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)


class FailOpenRedisCache(RedisCache):
    """
    Redis, but a Redis fault is a cache miss and not a failed request.

    Without this, a Redis outage would stop a supervisor from acknowledging a
    positive result, because every request asks the cache for its rate count.
    """

    def get(self, key, default=None, version=None):
        try:
            return super().get(key, default, version)
        except RedisError as exc:
            logger.warning("The cache is unavailable: %s", type(exc).__name__)
            return default

    def set(self, *args, **kwargs):
        try:
            super().set(*args, **kwargs)
        except RedisError as exc:
            logger.warning("The cache is unavailable: %s", type(exc).__name__)
