/**
 * Lightweight, zero-dependency in-memory client-side cache & request deduplicator
 * Implements SWR (Stale-While-Revalidate) & in-flight Promise coalescing.
 */

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();

/**
 * Returns cached data synchronously if available, or null.
 * Allows components to initialize state instantly with zero delay.
 */
export function getCachedData<T>(url: string): T | null {
  const entry = memoryCache.get(url);
  if (!entry) return null;
  return entry.data as T;
}

/**
 * Fetches data with in-memory caching and request deduplication.
 * If another request for the exact same URL is already pending, shares the same Promise.
 */
export async function fetchWithCache<T>(
  url: string,
  options?: { ttl?: number; forceRefresh?: boolean }
): Promise<T> {
  const ttl = options?.ttl ?? 30_000; // 30 seconds default TTL
  const now = Date.now();

  // 1. Check valid memory cache
  if (!options?.forceRefresh) {
    const cached = memoryCache.get(url);
    if (cached && now - cached.timestamp < ttl) {
      return cached.data as T;
    }
  }

  // 2. Check in-flight requests to deduplicate simultaneous calls
  if (inFlightRequests.has(url)) {
    return inFlightRequests.get(url) as Promise<T>;
  }

  // 3. Issue fetch request
  const requestPromise = (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
      }
      const data = await response.json();
      memoryCache.set(url, { data, timestamp: Date.now() });
      return data as T;
    } finally {
      inFlightRequests.delete(url);
    }
  })();

  inFlightRequests.set(url, requestPromise);
  return requestPromise;
}

/**
 * Invalidates cache by URL prefix or completely clears it.
 */
export function invalidateCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    memoryCache.clear();
    return;
  }
  for (const key of memoryCache.keys()) {
    if (key.startsWith(urlPrefix)) {
      memoryCache.delete(key);
    }
  }
}
