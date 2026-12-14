type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

/** In-memory fixed-window limiter (per client id, usually API key or IP). */
export function consumeRateLimit(
  clientId: string,
  max: number,
  windowMs: number,
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  let bucket = buckets.get(clientId);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(clientId, bucket);
  }
  if (bucket.count >= max) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count++;
  return { allowed: true };
}

/** Test helper — clears all windows. */
export function resetRateLimits() {
  buckets.clear();
}