import { NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import { buildVoucherExportFilter, parseVoucherExportQuery } from "@/lib/voucher-export";

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes("voucher.export")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const query = parseVoucherExportQuery(new URL(request.url));
    if (
      (query.fromDate && query.toDate && query.fromDate > query.toDate) ||
      (query.outletScope === "SINGLE" && !query.outletId) ||
      (query.outletScope === "SELECTED" && !query.outletIds.length)
    )
      return NextResponse.json({ error: "Export filters are incomplete or invalid." }, { status: 400 });
    const [summary] = await (await getDb())
      .collection("vouchers")
      .aggregate<{ count: number; totalPaise: number }>([
        { $match: buildVoucherExportFilter(query) },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            totalPaise: { $sum: "$totalPaise" },
          },
        },
      ])
      .toArray();
    return NextResponse.json({
      count: summary?.count ?? 0,
      totalPaise: summary?.totalPaise ?? 0,
    });
  } catch (error) {
    return apiError(error);
  }
}
