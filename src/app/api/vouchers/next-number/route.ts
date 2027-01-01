import { NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { getActor } from "@/lib/permissions";
import { getDb } from "@/lib/mongodb";
import type { OutletDocument } from "@/lib/models";
import { getVoucherOutletId } from "@/lib/vouchers";
import { previewNextVoucherNumber } from "@/lib/voucher-sequence";
import { objectIdSchema } from "@/lib/validation/common";

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      (actor.role !== "OUTLET_USER" && actor.role !== "MAIN_ADMIN") ||
      !actor.permissions.includes("voucher.create")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const requestedOutletId = new URL(request.url).searchParams.get("outletId") || undefined;
    if (requestedOutletId) objectIdSchema.parse(requestedOutletId);
    const outletId = getVoucherOutletId(actor, requestedOutletId);
    const outlet = await (await getDb())
      .collection<OutletDocument>("outlets")
      .findOne({ _id: outletId, active: true });
    if (!outlet)
      return NextResponse.json({ error: "Outlet is unavailable." }, { status: 400 });

    return NextResponse.json({
      voucherNo: await previewNextVoucherNumber(outletId),
      outletId: outletId.toHexString(),
    });
  } catch (error) {
    return apiError(error);
  }
}
