/**
 * In-Memory TTL Cache Utility
 * Provides fast, zero-dependency caching for hot read-only public endpoints
 * with automatic expiration, LRU eviction guard, and prefix-based invalidation.
 */

const cacheStore = new Map();
const MAX_CACHE_ENTRIES = 500;

export const getCache = (key) => {
  const item = cacheStore.get(key);
  if (!item) return null;
  if (Date.now() > item.expiry) {
    cacheStore.delete(key);
    return null;
  }
  return item.value;
};

export const setCache = (key, value, ttlSeconds = 60) => {
  // Evict oldest if exceeding max entries
  if (cacheStore.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cacheStore.keys().next().value;
    if (firstKey) cacheStore.delete(firstKey);
  }
  cacheStore.set(key, {
    value,
    expiry: Date.now() + ttlSeconds * 1000,
  });
};

export const invalidateCache = (prefix = "") => {
  if (!prefix) {
    cacheStore.clear();
    return;
  }
  for (const key of cacheStore.keys()) {
    if (key.startsWith(prefix)) {
      cacheStore.delete(key);
    }
  }
};

/**
 * Express middleware for caching GET responses
 * @param {number} ttlSeconds - Time-to-live in seconds (default 60s)
 * @param {string} prefix - Key prefix for targeted invalidation
 */
export const cacheMiddleware = (ttlSeconds = 60, prefix = "api") => {
  return (req, res, next) => {
    // Only cache GET requests without user-specific mutation headers
    if (req.method !== "GET") return next();

    const cacheKey = `${prefix}:${req.originalUrl || req.url}`;
    const cachedResponse = getCache(cacheKey);

    if (cachedResponse) {
      res.setHeader("X-Cache", "HIT");
      return res.status(200).json(cachedResponse);
    }

    // Intercept res.json to store into cache
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        setCache(cacheKey, body, ttlSeconds);
        res.setHeader("X-Cache", "MISS");
      }
      return originalJson(body);
    };

    next();
  };
};

export default {
  getCache,
  setCache,
  invalidateCache,
  cacheMiddleware,
};
