import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import type { VoucherDocument } from "@/lib/models";
import { dateOnlySchema, objectIdSchema } from "@/lib/validation/common";

export const voucherExportQuerySchema = z.object({
  outletScope: z.enum(["ALL", "SELECTED", "SINGLE"]).default("ALL"),
  outletId: objectIdSchema.optional(),
  outletIds: z.array(objectIdSchema).max(100).default([]),
  fromDate: dateOnlySchema.optional(),
  toDate: dateOnlySchema.optional(),
  statuses: z
    .array(z.enum(["APPROVED", "SUBMITTED", "REJECTED", "DRAFT"]))
    .min(1)
    .max(4)
    .default(["APPROVED"]),
  source: z.enum(["ALL", "MANUAL", "EXCEL_IMPORT"]).default("ALL"),
  voucherNos: z.array(z.string().trim().min(1).max(80)).max(500).default([]),
  layout: z
    .enum([
      "ALL_IN_ONE",
      "OUTLET_WISE",
      "SEPARATE_OUTLET_ZIP",
      "SEPARATE_VOUCHER_ZIP",
    ])
    .default("ALL_IN_ONE"),
});

export type VoucherExportQuery = z.infer<typeof voucherExportQuerySchema>;

export function parseVoucherExportQuery(url: URL): VoucherExportQuery {
  return voucherExportQuerySchema.parse({
    outletScope: url.searchParams.get("outletScope") ?? undefined,
    outletId: url.searchParams.get("outletId") || undefined,
    outletIds: url.searchParams.getAll("outletIdSelected"),
    fromDate: url.searchParams.get("fromDate") || undefined,
    toDate: url.searchParams.get("toDate") || undefined,
    statuses: url.searchParams.getAll("status").length
      ? url.searchParams.getAll("status")
      : ["APPROVED"],
    source: url.searchParams.get("source") ?? undefined,
    voucherNos: (url.searchParams.get("voucherNos") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    layout: url.searchParams.get("layout") ?? undefined,
  });
}

export function buildVoucherExportFilter(
  query: VoucherExportQuery,
): Filter<VoucherDocument> {
  const selectedIds =
    query.outletScope === "SINGLE"
      ? query.outletId
        ? [new ObjectId(query.outletId)]
        : []
      : query.outletScope === "SELECTED"
        ? query.outletIds.map((id) => new ObjectId(id))
        : undefined;
  return {
    ...(selectedIds ? { outletId: { $in: selectedIds } } : {}),
    status: { $in: query.statuses },
    ...(query.source !== "ALL" ? { source: query.source } : {}),
    ...(query.fromDate || query.toDate
      ? {
          voucherDate: {
            ...(query.fromDate ? { $gte: query.fromDate } : {}),
            ...(query.toDate ? { $lte: query.toDate } : {}),
          },
        }
      : {}),
    ...(query.voucherNos.length
      ? {
          voucherNoNormalized: {
            $in: query.voucherNos.map((item) => item.toLocaleUpperCase("en-IN")),
          },
        }
      : {}),
  };
}
