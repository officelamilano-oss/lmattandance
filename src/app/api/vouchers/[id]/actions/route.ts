import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { VoucherDocument } from "@/lib/models";
import { objectIdSchema } from "@/lib/validation/common";
import { canTransitionVoucher } from "@/lib/vouchers";

const actionSchema = z.object({
  action: z.enum(["SUBMIT", "APPROVE", "REJECT"]),
  rejectReason: z.string().trim().min(2).max(500).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const { id } = await context.params;
    const voucherId = new ObjectId(objectIdSchema.parse(id));
    const input = actionSchema.parse(await readJson<unknown>(request));
    const adminAction = input.action === "APPROVE" || input.action === "REJECT";
    if (adminAction) {
      if (
        actor.role !== "MAIN_ADMIN" ||
        !actor.permissions.includes("voucher.approve")
      )
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    } else if (
      actor.role !== "OUTLET_USER" ||
      !actor.permissions.includes("voucher.submit") ||
      actor.outletIds.length !== 1
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    if (input.action === "REJECT" && !input.rejectReason)
      return NextResponse.json(
        { error: "A rejection reason is required." },
        { status: 400 },
      );

    const db = await getDb();
    const filter = {
      _id: voucherId,
      ...(actor.role === "OUTLET_USER"
        ? { outletId: actor.outletIds[0] }
        : {}),
    };
    const vouchers = db.collection<VoucherDocument>("vouchers");
    const voucher = await vouchers.findOne(filter);
    if (!voucher)
      return NextResponse.json({ error: "Voucher not found." }, { status: 404 });
    if (!canTransitionVoucher(actor.role, voucher.status, input.action))
      return NextResponse.json(
        { error: "This voucher cannot make that status transition." },
        { status: 409 },
      );
    const now = new Date();
    const status =
      input.action === "SUBMIT"
        ? "SUBMITTED"
        : input.action === "APPROVE"
          ? "APPROVED"
          : "REJECTED";
    const update = await vouchers.updateOne(
      { _id: voucher._id, status: voucher.status, updatedAt: voucher.updatedAt },
      {
        $set: {
          status,
          updatedById: actor.id,
          updatedAt: now,
          ...(input.action === "SUBMIT"
            ? { submittedAt: now, submittedById: actor.id }
            : {}),
          ...(input.action === "APPROVE"
            ? { approvedAt: now, approvedById: actor.id }
            : {}),
          ...(input.action === "REJECT"
            ? { rejectReason: input.rejectReason }
            : {}),
        },
        ...(input.action === "SUBMIT" || input.action === "APPROVE"
          ? { $unset: { rejectReason: "" } }
          : {}),
      },
    );
    if (!update.matchedCount)
      return NextResponse.json(
        { error: "Voucher changed. Reload and retry." },
        { status: 409 },
      );
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: {
        SUBMIT: "VOUCHER_SUBMITTED",
        APPROVE: "VOUCHER_APPROVED",
        REJECT: "VOUCHER_REJECTED",
      }[input.action],
      entityType: "voucher",
      entityId: voucher._id.toHexString(),
      entityLabel: voucher.voucherNo,
      outletId: voucher.outletId,
      ...(input.rejectReason ? { reason: input.rejectReason } : {}),
      changes: {
        status: { before: voucher.status, after: status },
      },
    });
    const updatedVoucher = await vouchers.findOne({ _id: voucher._id });
    return NextResponse.json({ voucher: updatedVoucher });
  } catch (error) {
    return apiError(error);
  }
}
