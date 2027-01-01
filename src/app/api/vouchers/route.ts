import { ObjectId, type Filter } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type {
  OutletDocument,
  UserDocument,
  VoucherDocument,
  VoucherStatus,
} from "@/lib/models";
import { voucherInputSchema } from "@/lib/validation/business";
import { dateOnlySchema, objectIdSchema } from "@/lib/validation/common";
import {
  canSubmitVoucher,
  canTransitionVoucher,
  getVoucherOutletId,
  totalVoucherPaise,
} from "@/lib/vouchers";
import { allocateNextVoucherNumber } from "@/lib/voucher-sequence";

const listQuerySchema = z.object({
  outletId: objectIdSchema.optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]).optional(),
  fromDate: dateOnlySchema.optional(),
  toDate: dateOnlySchema.optional(),
  q: z.string().trim().max(100).default(""),
});


const createSchema = z.object({
  outletId: objectIdSchema.optional(),
  action: z.enum(["SAVE_DRAFT", "SUBMIT", "APPROVE"]).default("SAVE_DRAFT"),
  voucher: voucherInputSchema,
});

function isAllowedReadRole(role: string) {
  return role === "MAIN_ADMIN" || role === "OUTLET_USER";
}

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      !isAllowedReadRole(actor.role) ||
      !actor.permissions.includes("voucher.read")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const url = new URL(request.url);
    const query = listQuerySchema.parse({
      outletId: url.searchParams.get("outletId") || undefined,
      status: url.searchParams.get("status") || undefined,
      fromDate: url.searchParams.get("fromDate") || undefined,
      toDate: url.searchParams.get("toDate") || undefined,
      q: url.searchParams.get("q") || "",
    });
    if (query.fromDate && query.toDate && query.fromDate > query.toDate)
      return NextResponse.json({ error: "Date range is invalid." }, { status: 400 });

    const db = await getDb();
    const outletIds =
      actor.role === "MAIN_ADMIN"
        ? query.outletId
          ? [new ObjectId(query.outletId)]
          : undefined
        : [getVoucherOutletId(actor, query.outletId)];
    const filter: Filter<VoucherDocument> = {
      ...(outletIds ? { outletId: { $in: outletIds } } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.fromDate || query.toDate
        ? {
            voucherDate: {
              ...(query.fromDate ? { $gte: query.fromDate } : {}),
              ...(query.toDate ? { $lte: query.toDate } : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            $or: [
              { voucherNo: { $regex: query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
              { name: { $regex: query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
            ],
          }
        : {}),
    };
    const vouchers = await db
      .collection<VoucherDocument>("vouchers")
      .find(filter)
      .sort({ voucherDate: -1, createdAt: -1 })
      .limit(500)
      .toArray();
    const ids = [
      ...new Map(
        vouchers.map((voucher) => [
          voucher.outletId.toHexString(),
          voucher.outletId,
        ]),
      ).values(),
    ];
    const userIds = [
      ...new Map(
        vouchers.map((voucher) => [
          voucher.createdById.toHexString(),
          voucher.createdById,
        ]),
      ).values(),
    ];
    const [outlets, users] = await Promise.all([
      ids.length
        ? db.collection<OutletDocument>("outlets").find({ _id: { $in: ids } }).toArray()
        : Promise.resolve([] as OutletDocument[]),
      userIds.length
        ? db
            .collection<UserDocument>("users")
            .find({ _id: { $in: userIds } }, { projection: { name: 1 } })
            .toArray()
        : Promise.resolve([] as UserDocument[]),
    ]);
    const outletById = new Map(outlets.map((outlet) => [outlet._id.toHexString(), outlet]));
    const userById = new Map(users.map((user) => [user._id.toHexString(), user]));
    return NextResponse.json({
      vouchers: vouchers.map((voucher) => ({
        ...voucher,
        outlet: outletById.get(voucher.outletId.toHexString())
          ? {
              code: outletById.get(voucher.outletId.toHexString())!.code,
              name: outletById.get(voucher.outletId.toHexString())!.name,
            }
          : null,
        createdByName: userById.get(voucher.createdById.toHexString())?.name ?? "",
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "OUTLET_USER" &&
      actor.role !== "MAIN_ADMIN"
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (!actor.permissions.includes("voucher.create"))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const body = createSchema.parse(await readJson<unknown>(request));
    if (
      body.action === "SUBMIT" &&
      (!canSubmitVoucher(actor.role, actor.permissions, actor.outletIds.length) ||
        !canTransitionVoucher(actor.role, "DRAFT", "SUBMIT"))
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (
      body.action === "APPROVE" &&
      (actor.role !== "MAIN_ADMIN" ||
        !actor.permissions.includes("voucher.approve"))
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const outletId = getVoucherOutletId(actor, body.outletId);
    const db = await getDb();
    const outlet = await db
      .collection<OutletDocument>("outlets")
      .findOne({ _id: outletId, active: true });
    if (!outlet)
      return NextResponse.json({ error: "Outlet is unavailable." }, { status: 400 });

    const status: VoucherStatus =
      body.action === "SUBMIT"
        ? "SUBMITTED"
        : body.action === "APPROVE"
          ? "APPROVED"
          : "DRAFT";
    const vouchers = db.collection<VoucherDocument>("vouchers");
    let document: VoucherDocument | null = null;
    for (let attempt = 0; attempt < 5 && !document; attempt += 1) {
      const voucherNo = await allocateNextVoucherNumber(outletId);
      const now = new Date();
      const candidate: VoucherDocument = {
        _id: new ObjectId(),
        outletId,
        createdById: actor.id,
        updatedById: actor.id,
        ...body.voucher,
        showSignature:
          actor.role === "OUTLET_USER" ? true : body.voucher.showSignature,
        signatureVisibilitySetByAdmin: actor.role === "MAIN_ADMIN",
        voucherNo,
        voucherNoNormalized: voucherNo.toLocaleUpperCase("en-IN"),
        rows: body.voucher.rows,
        totalPaise: totalVoucherPaise(body.voucher.rows),
        status,
        source: "MANUAL",
        createdAt: now,
        updatedAt: now,
        ...(status === "SUBMITTED"
          ? { submittedAt: now, submittedById: actor.id }
          : {}),
        ...(status === "APPROVED"
          ? { approvedAt: now, approvedById: actor.id }
          : {}),
      };
      try {
        await vouchers.insertOne(candidate);
        document = candidate;
      } catch (error) {
        if (!isVoucherNumberDuplicate(error) || attempt === 4) throw error;
      }
    }
    if (!document) throw new Error("Could not create a voucher number for this outlet.");
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action:
        status === "SUBMITTED"
          ? "VOUCHER_SUBMITTED"
          : status === "APPROVED"
            ? "VOUCHER_APPROVED"
            : "VOUCHER_CREATED",
      entityType: "voucher",
      entityId: document._id.toHexString(),
      entityLabel: `${outlet.code} ${document.voucherNo}`,
      outletId,
      changes: { status: { before: "", after: status } },
    });
    return NextResponse.json({ voucher: document }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

function isVoucherNumberDuplicate(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error))
    return false;
  if (error.code !== 11000) return false;
  if ("keyPattern" in error && typeof error.keyPattern === "object" && error.keyPattern)
    return "voucherNoNormalized" in error.keyPattern;
  return (
    "message" in error &&
    typeof error.message === "string" &&
    error.message.includes("vouchers_outlet_number_unique")
  );
}
