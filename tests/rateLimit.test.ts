import test from "node:test";
import assert from "node:assert";
import { consumeRateLimit, resetRateLimits } from "../src/rateLimit.ts";

test("allows up to max requests per window", () => {
  resetRateLimits();
  assert.equal(consumeRateLimit("k", 3, 60_000).allowed, true);
  assert.equal(consumeRateLimit("k", 3, 60_000).allowed, true);
  assert.equal(consumeRateLimit("k", 3, 60_000).allowed, true);
  const blocked = consumeRateLimit("k", 3, 60_000);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.ok(blocked.retryAfterSec >= 1);
});

test("limits are isolated per client id", () => {
  resetRateLimits();
  assert.equal(consumeRateLimit("a", 1, 60_000).allowed, true);
  assert.equal(consumeRateLimit("b", 1, 60_000).allowed, true);
  assert.equal(consumeRateLimit("a", 1, 60_000).allowed, false);
});