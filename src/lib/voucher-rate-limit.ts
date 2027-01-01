import { getDb } from "@/lib/mongodb";

type VoucherRateLimit = {
  _id: string;
  count: number;
  expiresAt: Date;
};

export async function consumeVoucherRateLimit(
  actorId: string,
  action: "IMPORT" | "EXPORT",
) {
  const settings =
    action === "IMPORT"
      ? { limit: 12, windowMs: 60 * 60 * 1000 }
      : { limit: 30, windowMs: 60 * 60 * 1000 };
  const now = new Date();
  const windowStart = Math.floor(now.getTime() / settings.windowMs);
  const id = `${actorId}:${action}:${windowStart}`;
  const collection =
    (await getDb()).collection<VoucherRateLimit>("voucherRateLimits");
  await collection.updateOne(
    { _id: id },
    {
      $setOnInsert: {
        count: 0,
        expiresAt: new Date((windowStart + 2) * settings.windowMs),
      },
    },
    { upsert: true },
  );
  const updated = await collection.findOneAndUpdate(
    { _id: id, count: { $lt: settings.limit } },
    { $inc: { count: 1 } },
    { returnDocument: "after" },
  );
  return updated !== null;
}
