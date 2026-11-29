import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getRedisClient } from "../src/lib/redis";

async function main() {
  const redis = await getRedisClient();
  if (!redis)
    throw new Error("Set REDIS_URL before testing Redis.");

  const key = `la-milano:redis-smoke:${randomUUID()}`;
  try {
    await redis.set(key, "connected", { EX: 60 });
    assert.equal(await redis.get(key), "connected");
    console.log("Redis connection, write, and read verified.");
  } finally {
    await redis.del(key);
  }
}

main().catch((error: unknown) => {
  console.error("Redis smoke test failed.", error);
  process.exitCode = 1;
});
