import assert from "node:assert/strict";
import test from "node:test";
import { getRedisClient } from "./redis";

test("does not connect to Redis when explicitly disabled", async () => {
  const originalEnabled = process.env.REDIS_ENABLED;
  const originalUrl = process.env.REDIS_URL;

  process.env.REDIS_ENABLED = " FALSE ";
  process.env.REDIS_URL = "not-a-redis-url";

  try {
    assert.equal(await getRedisClient(), null);
  } finally {
    if (originalEnabled === undefined) delete process.env.REDIS_ENABLED;
    else process.env.REDIS_ENABLED = originalEnabled;

    if (originalUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalUrl;
  }
});
