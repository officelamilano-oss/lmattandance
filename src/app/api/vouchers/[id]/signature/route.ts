import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { VoucherDocument } from "@/lib/models";
import { objectIdSchema } from "@/lib/validation/common";
import { z } from "zod";

const signaturePreferenceSchema = z.object({ showSignature: z.boolean() });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes("voucher.settings")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const { id } = await context.params;
    const voucherId = new ObjectId(objectIdSchema.parse(id));
    const { showSignature } = signaturePreferenceSchema.parse(
      await readJson<unknown>(request),
    );
    const collection = (await getDb()).collection<VoucherDocument>("vouchers");
    const voucher = await collection.findOne({ _id: voucherId });
    if (!voucher)
      return NextResponse.json({ error: "Voucher not found." }, { status: 404 });
    if (voucher.status === "APPROVED")
      return NextResponse.json(
        { error: "Approved vouchers cannot be changed." },
        { status: 409 },
      );
    const updated = await collection.updateOne(
      { _id: voucherId, status: voucher.status, updatedAt: voucher.updatedAt },
      {
        $set: {
          showSignature,
          signatureVisibilitySetByAdmin: true,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      },
    );
    if (!updated.matchedCount)
      return NextResponse.json({ error: "Voucher changed. Reload and retry." }, { status: 409 });
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_SIGNATURE_VISIBILITY_CHANGED",
      entityType: "voucher",
      entityId: voucherId.toHexString(),
      entityLabel: voucher.voucherNo,
      outletId: voucher.outletId,
      changes: {
        showSignature: { before: voucher.showSignature, after: showSignature },
      },
    });
    return NextResponse.json({ showSignature });
  } catch (error) {
    return apiError(error);
  }
}
