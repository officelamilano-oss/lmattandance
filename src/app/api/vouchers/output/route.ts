import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { VoucherDocument } from "@/lib/models";
import { objectIdSchema } from "@/lib/validation/common";

const outputSchema = z.object({
  action: z.enum(["DOWNLOAD", "PRINT"]),
  ids: z.array(objectIdSchema).min(1).max(500),
});

export async function POST(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const body = outputSchema.parse(await readJson<unknown>(request));
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes(
        body.action === "DOWNLOAD" ? "voucher.download" : "voucher.print",
      )
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (new Set(body.ids).size !== body.ids.length)
      return NextResponse.json({ error: "Voucher IDs must be unique." }, { status: 400 });
    if (body.action === "PRINT" && body.ids.length > 2)
      return NextResponse.json(
        { error: "Print 1 or 2 vouchers on one A4 page at a time." },
        { status: 400 },
      );
    if (body.action === "DOWNLOAD" && body.ids.length > 200)
      return NextResponse.json(
        { error: "Bulk PDF output is limited to 200 vouchers per request." },
        { status: 400 },
      );

    const ids = body.ids.map((id) => new ObjectId(id));
    const vouchers = await (await getDb())
      .collection<VoucherDocument>("vouchers")
      .find({ _id: { $in: ids }, status: "APPROVED" })
      .toArray();
    if (vouchers.length !== ids.length)
      return NextResponse.json(
        { error: "Only approved vouchers can be printed or downloaded." },
        { status: 409 },
      );
    const action = body.action === "DOWNLOAD" ? "VOUCHER_DOWNLOADED" : "VOUCHER_PRINTED";
    for (const voucher of vouchers)
      await writeAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        action,
        entityType: "voucher",
        entityId: voucher._id.toHexString(),
        entityLabel: voucher.voucherNo,
        outletId: voucher.outletId,
      });
    return NextResponse.json({ audited: vouchers.length });
  } catch (error) {
    return apiError(error);
  }
}
