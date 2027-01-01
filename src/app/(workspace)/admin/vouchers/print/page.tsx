import "../../../../globals.css";
import { ObjectId } from "mongodb";
import { redirect } from "next/navigation";
import { VoucherPrintPage, type VoucherView } from "@/components/voucher-pages";
import type { OutletDocument, VoucherDocument } from "@/lib/models";
import { getDb } from "@/lib/mongodb";
import { requireActor } from "@/lib/permissions";

export default async function VoucherPrintRoute({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string; mode?: string; style?: string }>;
}) {
  const actor = await requireActor("voucher.print");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  const params = await searchParams;
  const ids = (params.ids ?? "").split(",").filter(Boolean);
  const mode = params.mode === "print" ? "print" : "download";
  const textStyles = [
    "normal",
    "hand1",
    "hand2",
    "hand3",
    "hand4",
    "hand5",
    "hand6",
    "hand7",
  ] as const;
  const textStyle = textStyles.find((style) => style === params.style) ?? "normal";
  if (
    ids.length < 1 ||
    ids.length > (mode === "print" ? 2 : 200) ||
    ids.some((id) => !ObjectId.isValid(id))
  )
    redirect("/admin/vouchers");
  const db = await getDb();
  const documents = await db
    .collection<VoucherDocument>("vouchers")
    .find({
      _id: { $in: ids.map((id) => new ObjectId(id)) },
      status: "APPROVED",
    })
    .toArray();
  const outletIds = [
    ...new Map(
      documents.map((voucher) => [
        voucher.outletId.toHexString(),
        voucher.outletId,
      ]),
    ).values(),
  ];
  const outlets = outletIds.length
    ? await db
        .collection<OutletDocument>("outlets")
        .find({ _id: { $in: outletIds } })
        .project({ code: 1, name: 1 })
        .toArray()
    : [];
  const outletById = new Map(
    outlets.map((outlet) => [outlet._id.toHexString(), outlet]),
  );
  const byId = new Map(documents.map((voucher) => [voucher._id.toHexString(), voucher]));
  const vouchers: VoucherView[] = ids.flatMap((id) => {
    const voucher = byId.get(id);
    if (!voucher) return [];
    return [{
      ...voucher,
      _id: voucher._id.toHexString(),
      outletId: voucher.outletId.toHexString(),
      outlet: outletById.get(voucher.outletId.toHexString())
        ? {
            code: outletById.get(voucher.outletId.toHexString())!.code,
            name: outletById.get(voucher.outletId.toHexString())!.name,
          }
        : null,
      createdById: voucher.createdById.toHexString(),
      rows: voucher.rows,
      createdAt: voucher.createdAt.toISOString(),
      updatedAt: voucher.updatedAt.toISOString(),
      ...(voucher.submittedAt
        ? { submittedAt: voucher.submittedAt.toISOString() }
        : {}),
      ...(voucher.approvedAt
        ? { approvedAt: voucher.approvedAt.toISOString() }
        : {}),
    }];
  });
  if (vouchers.length !== ids.length) redirect("/unauthorized");
  return (
    <VoucherPrintPage
      vouchers={vouchers}
      mode={mode}
      initialTextStyle={textStyle}
    />
  );
}
