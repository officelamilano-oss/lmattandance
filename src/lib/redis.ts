import "server-only";

import { createClient } from "redis";

type RedisClient = ReturnType<typeof createClient>;

let client: RedisClient | undefined;
let connection: Promise<RedisClient> | undefined;

export async function getRedisClient(): Promise<RedisClient | null> {
  if (process.env.REDIS_ENABLED?.trim().toLowerCase() === "false") return null;

  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;

  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "redis:" && parsedUrl.protocol !== "rediss:")
    throw new Error("REDIS_URL must use the redis:// or rediss:// protocol.");

  if (client?.isReady) return client;
  if (connection) return connection;

  client = createClient({ url });
  client.on("error", () => {
    console.error("Redis client connection error.");
  });
  const connectingClient = client;
  connection = connectingClient
    .connect()
    .then(() => connectingClient)
    .catch((error: unknown) => {
      connectingClient.destroy();
      if (client === connectingClient) client = undefined;
      connection = undefined;
      throw error;
    });

  return connection;
}
