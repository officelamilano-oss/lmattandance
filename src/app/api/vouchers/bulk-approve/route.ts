import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { VoucherDocument } from "@/lib/models";
import { objectIdSchema } from "@/lib/validation/common";

const bulkSchema = z.object({
  ids: z.array(objectIdSchema).min(1).max(500).refine(
    (ids) => new Set(ids).size === ids.length,
    "Voucher IDs must be unique.",
  ),
});

export async function POST(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes("voucher.approve")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const { ids } = bulkSchema.parse(await readJson<unknown>(request));
    const db = await getDb();
    const collection = db.collection<VoucherDocument>("vouchers");
    const approved: VoucherDocument[] = [];
    let failedCount = 0;
    for (const id of ids) {
      const voucherId = new ObjectId(id);
      const voucher = await collection.findOne({ _id: voucherId, status: "SUBMITTED" });
      if (!voucher) {
        failedCount += 1;
        continue;
      }
      const now = new Date();
      const result = await collection.updateOne(
        { _id: voucherId, status: "SUBMITTED", updatedAt: voucher.updatedAt },
        {
          $set: {
            status: "APPROVED",
            approvedAt: now,
            approvedById: actor.id,
            updatedById: actor.id,
            updatedAt: now,
          },
        },
      );
      if (!result.matchedCount) {
        failedCount += 1;
        continue;
      }
      approved.push(voucher);
      await writeAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        action: "VOUCHER_APPROVED",
        entityType: "voucher",
        entityId: voucherId.toHexString(),
        entityLabel: voucher.voucherNo,
        outletId: voucher.outletId,
        changes: { status: { before: "SUBMITTED", after: "APPROVED" } },
      });
    }
    return NextResponse.json({
      approvedCount: approved.length,
      failedCount,
    });
  } catch (error) {
    return apiError(error);
  }
}
