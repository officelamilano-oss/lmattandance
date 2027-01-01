import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { OutletDocument, VoucherDocument } from "@/lib/models";
import { voucherInputSchema } from "@/lib/validation/business";
import { objectIdSchema } from "@/lib/validation/common";
import {
  canDeleteVoucher,
  canEditVoucher,
  totalVoucherPaise,
} from "@/lib/vouchers";

type RouteContext = { params: Promise<{ id: string }> };

async function findVoucher(context: RouteContext) {
  const { id } = await context.params;
  const parsedId = objectIdSchema.parse(id);
  const actor = await getActor();
  if (!actor) return { response: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  if (
    (actor.role !== "MAIN_ADMIN" && actor.role !== "OUTLET_USER") ||
    !actor.permissions.includes("voucher.read")
  )
    return { response: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  const filter = {
    _id: new ObjectId(parsedId),
    ...(actor.role === "OUTLET_USER"
      ? { outletId: { $in: actor.outletIds } }
      : {}),
  };
  const db = await getDb();
  const voucher = await db.collection<VoucherDocument>("vouchers").findOne(filter);
  if (!voucher)
    return { response: NextResponse.json({ error: "Voucher not found." }, { status: 404 }) };
  return { actor, db, voucher };
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const result = await findVoucher(context);
    if ("response" in result) return result.response;
    const outlet = await result.db
      .collection<OutletDocument>("outlets")
      .findOne(
        { _id: result.voucher.outletId },
        { projection: { code: 1, name: 1 } },
      );
    return NextResponse.json({
      voucher: {
        ...result.voucher,
        outlet: outlet ? { code: outlet.code, name: outlet.name } : null,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const result = await findVoucher(context);
    if ("response" in result) return result.response;
    const { actor, db, voucher } = result;
    if (!actor.permissions.includes("voucher.create"))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (!canEditVoucher(actor.role, actor.outletIds, voucher))
      return NextResponse.json(
        { error: "This voucher is locked and cannot be edited." },
        { status: 409 },
      );
    const parsed = voucherInputSchema.parse(await readJson<unknown>(request));
    const now = new Date();
    const voucherNo = voucher.voucherNo;
    const updated = await db.collection<VoucherDocument>("vouchers").updateOne(
      { _id: voucher._id, status: voucher.status, updatedAt: voucher.updatedAt },
      {
        $set: {
          ...parsed,
          showSignature:
            actor.role === "MAIN_ADMIN"
              ? parsed.showSignature
              : voucher.signatureVisibilitySetByAdmin === true
                ? voucher.showSignature
                : true,
          signatureVisibilitySetByAdmin:
            actor.role === "MAIN_ADMIN" ||
            voucher.signatureVisibilitySetByAdmin === true,
          voucherNo,
          voucherNoNormalized: voucherNo.toLocaleUpperCase("en-IN"),
          totalPaise: totalVoucherPaise(parsed.rows),
          updatedById: actor.id,
          updatedAt: now,
        },
      },
    );
    if (!updated.matchedCount)
      return NextResponse.json(
        { error: "Voucher changed while you were editing it. Reload and retry." },
        { status: 409 },
      );
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_EDITED",
      entityType: "voucher",
      entityId: voucher._id.toHexString(),
      entityLabel: voucherNo,
      outletId: voucher.outletId,
    });
    const fresh = await db.collection<VoucherDocument>("vouchers").findOne({ _id: voucher._id });
    return NextResponse.json({ voucher: fresh });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const result = await findVoucher(context);
    if ("response" in result) return result.response;
    const { actor, db, voucher } = result;
    if (!actor.permissions.includes("voucher.create"))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (!canDeleteVoucher(actor.role, actor.outletIds, voucher))
      return NextResponse.json(
        { error: "Only draft or rejected outlet vouchers can be deleted." },
        { status: 409 },
      );
    const removed = await db.collection<VoucherDocument>("vouchers").deleteOne({
      _id: voucher._id,
      status: voucher.status,
      updatedAt: voucher.updatedAt,
    });
    if (!removed.deletedCount)
      return NextResponse.json({ error: "Voucher changed. Reload and retry." }, { status: 409 });
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_DELETED",
      entityType: "voucher",
      entityId: voucher._id.toHexString(),
      entityLabel: voucher.voucherNo,
      outletId: voucher.outletId,
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return apiError(error);
  }
}
