import type { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import type { VoucherDocument } from "@/lib/models";
import { getNextVoucherSequenceNumber } from "@/lib/vouchers";

type VoucherSequenceDocument = {
  _id: string;
  nextNumber: number;
  updatedAt: Date;
};

async function getHighestNumericVoucherNumber(outletId: ObjectId) {
  const vouchers = await (await getDb())
    .collection<VoucherDocument>("vouchers")
    .find({ outletId, voucherNo: /^\d+$/ })
    .project({ voucherNo: 1 })
    .toArray();
  return vouchers.reduce((highest, voucher) => {
    const number = Number(voucher.voucherNo);
    return Number.isSafeInteger(number) ? Math.max(highest, number) : highest;
  }, 0);
}

export async function previewNextVoucherNumber(outletId: ObjectId) {
  const counters =
    (await getDb()).collection<VoucherSequenceDocument>("voucherSequences");
  const [counter, highestExisting] = await Promise.all([
    counters.findOne({ _id: outletId.toHexString() }),
    getHighestNumericVoucherNumber(outletId),
  ]);
  return String(getNextVoucherSequenceNumber(counter?.nextNumber, highestExisting));
}

export async function allocateNextVoucherNumber(outletId: ObjectId) {
  const counters =
    (await getDb()).collection<VoucherSequenceDocument>("voucherSequences");
  const id = outletId.toHexString();

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const highestExisting = await getHighestNumericVoucherNumber(outletId);
    const current = await counters.findOne({ _id: id });
    const nextNumber = getNextVoucherSequenceNumber(
      current?.nextNumber,
      highestExisting,
    );
    const now = new Date();

    if (!current) {
      try {
        await counters.insertOne({ _id: id, nextNumber, updatedAt: now });
        return String(nextNumber);
      } catch (error) {
        if (isDuplicateKeyError(error)) continue;
        throw error;
      }
    }

    const result = await counters.updateOne(
      { _id: id, nextNumber: current.nextNumber },
      { $set: { nextNumber, updatedAt: now } },
    );
    if (result.matchedCount === 1) return String(nextNumber);
  }

  throw new Error("Could not allocate a unique voucher number for this outlet.");
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}
