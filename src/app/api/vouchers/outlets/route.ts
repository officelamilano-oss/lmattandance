import { NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { OutletDocument } from "@/lib/models";

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    if (
      (actor.role !== "MAIN_ADMIN" && actor.role !== "OUTLET_USER") ||
      !actor.permissions.includes("voucher.create")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const activeOnly =
      new URL(request.url).searchParams.get("activeOnly") === "1";
    const outlets = await (await getDb())
      .collection<OutletDocument>("outlets")
      .find({
        ...(actor.role === "OUTLET_USER"
          ? { _id: { $in: actor.outletIds } }
          : {}),
        ...(activeOnly ? { active: true } : {}),
      })
      .project({ code: 1, name: 1, active: 1 })
      .sort({ code: 1 })
      .toArray();

    return NextResponse.json(
      outlets.map((outlet) => ({
        _id: outlet._id.toHexString(),
        code: outlet.code,
        name: outlet.name,
        active: outlet.active,
      })),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
