import ExcelJS from "exceljs";
import JSZip from "jszip";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { writeAudit } from "@/lib/audit";
import { apiError } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { OutletDocument, UserDocument, VoucherDocument } from "@/lib/models";
import { formatIndianAmountInWords } from "@/lib/voucher-format";
import {
  buildVoucherExportFilter,
  parseVoucherExportQuery,
} from "@/lib/voucher-export";
import { consumeVoucherRateLimit } from "@/lib/voucher-rate-limit";

function safeText(value: string) {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

function rupees(paise: number) {
  return paise / 100;
}

function arrayBuffer(bytes: Uint8Array) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

const voucherHeaders = [
  "Outlet Code",
  "Outlet Name",
  "Voucher No",
  "Voucher Date",
  "Received From",
  "On Account Of",
  "Name",
  "Sum in Words",
  "Total (Rs.)",
  "Received By",
  "Approved By (label)",
  "Status",
  "Source",
  "Created By",
  "Submitted At",
  "Approved By (user)",
  "Approved At",
  "Line Items Count",
  "Reject Reason",
];
const detailHeaders = [
  "Outlet Code",
  "Voucher No",
  "Voucher Date",
  "Line No",
  "Details",
  "Amount (Rs.)",
];

function styleSheet(sheet: ExcelJS.Worksheet, headerRow: number, lastColumn: number) {
  const header = sheet.getRow(headerRow);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF254D46" },
  };
  header.alignment = { vertical: "middle", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: headerRow }];
  sheet.autoFilter = {
    from: { row: headerRow, column: 1 },
    to: { row: headerRow, column: lastColumn },
  };
}

function setVoucherRows(
  sheet: ExcelJS.Worksheet,
  vouchers: VoucherDocument[],
  outlets: Map<string, OutletDocument>,
  users: Map<string, UserDocument>,
  startRow = 1,
) {
  sheet.addRow(voucherHeaders);
  styleSheet(sheet, startRow, voucherHeaders.length);
  let rowIndex = startRow + 1;
  for (const voucher of vouchers) {
    const outlet = outlets.get(voucher.outletId.toHexString());
    sheet.addRow([
      safeText(outlet?.code ?? ""),
      safeText(outlet?.name ?? ""),
      safeText(voucher.voucherNo),
      new Date(`${voucher.voucherDate}T00:00:00.000Z`),
      safeText(voucher.receivedFrom),
      safeText(voucher.onAccountOf),
      safeText(voucher.name),
      safeText(
        voucher.wordsAuto
          ? formatIndianAmountInWords(voucher.totalPaise)
          : voucher.wordsManual ?? "",
      ),
      rupees(voucher.totalPaise),
      safeText(voucher.receivedBy),
      safeText(voucher.approvedByLabel),
      voucher.status,
      voucher.source,
      safeText(users.get(voucher.createdById.toHexString())?.name ?? ""),
      voucher.submittedAt ?? null,
      safeText(
        voucher.approvedById
          ? users.get(voucher.approvedById.toHexString())?.name ?? ""
          : "",
      ),
      voucher.approvedAt ?? null,
      voucher.rows.length,
      safeText(voucher.rejectReason ?? ""),
    ]);
    sheet.getCell(rowIndex, 4).numFmt = "dd/mm/yyyy";
    sheet.getCell(rowIndex, 9).numFmt =
      '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
    rowIndex += 1;
  }
  sheet.addRow([
    "", "", "", "", "", "", "", "TOTAL",
    {
      formula:
        rowIndex === startRow + 1
          ? "0"
          : `SUM(I${startRow + 1}:I${rowIndex - 1})`,
    },
  ]);
  sheet.getCell(rowIndex, 9).numFmt =
    '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
  sheet.columns = voucherHeaders.map((header) => ({
    header,
    width: header === "Reject Reason" || header === "Sum in Words" ? 32 : 18,
  }));
  return rowIndex + 2;
}

function safeSheetName(value: string) {
  const cleaned = value.replace(/[\\/?*:[\]]/g, "_").slice(0, 31);
  return cleaned || "Outlet";
}

function groupByOutlet(vouchers: VoucherDocument[]) {
  const groups = new Map<string, VoucherDocument[]>();
  for (const voucher of vouchers) {
    const key = voucher.outletId.toHexString();
    groups.set(key, [...(groups.get(key) ?? []), voucher]);
  }
  return groups;
}

function buildWorkbook(
  vouchers: VoucherDocument[],
  outlets: Map<string, OutletDocument>,
  users: Map<string, UserDocument>,
  outletWise: boolean,
) {
  const workbook = new ExcelJS.Workbook();
  if (outletWise) {
    const summary = workbook.addWorksheet("Summary");
    summary.addRow(["Outlet", "Voucher Count", "Total (Rs.)"]);
    styleSheet(summary, 1, 3);
    const groups = groupByOutlet(vouchers);
    for (const [outletId, group] of groups) {
      const outlet = outlets.get(outletId);
      const sheet = workbook.addWorksheet(
        safeSheetName(outlet?.code || outletId),
      );
      const nextRow = setVoucherRows(sheet, group, outlets, users);
      setDetailRows(sheet, group, outlets, nextRow);
      summary.addRow([
        safeText(outlet?.code ?? ""),
        group.length,
        group.reduce((sum, item) => sum + rupees(item.totalPaise), 0),
      ]);
    }
    for (let row = 2; row <= summary.rowCount; row += 1)
      summary.getCell(row, 3).numFmt =
        '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
    const lastSummaryRow = summary.rowCount;
    summary.addRow([
      "Grand total",
      { formula: `SUM(B2:B${lastSummaryRow})` },
      { formula: `SUM(C2:C${lastSummaryRow})` },
    ]);
  } else {
    const sheet = workbook.addWorksheet("Vouchers");
    const nextRow = setVoucherRows(sheet, vouchers, outlets, users);
    setDetailRows(sheet, vouchers, outlets, nextRow);
  }
  return workbook;
}

function setDetailRows(
  sheet: ExcelJS.Worksheet,
  vouchers: VoucherDocument[],
  outlets: Map<string, OutletDocument>,
  startRow: number,
) {
  sheet.getCell(startRow, 1).value = "Details";
  sheet.getCell(startRow, 1).font = { bold: true, size: 14 };
  const headerRow = startRow + 1;
  sheet.insertRow(headerRow, detailHeaders);
  styleSheet(sheet, headerRow, detailHeaders.length);
  let rowIndex = headerRow + 1;
  for (const voucher of vouchers) {
    const outletCode = outlets.get(voucher.outletId.toHexString())?.code ?? "";
    for (const item of voucher.rows) {
      sheet.addRow([
        safeText(outletCode),
        safeText(voucher.voucherNo),
        new Date(`${voucher.voucherDate}T00:00:00.000Z`),
        item.lineNo,
        safeText(item.details),
        rupees(item.amountPaise),
      ]);
      sheet.getCell(rowIndex, 3).numFmt = "dd/mm/yyyy";
      sheet.getCell(rowIndex, 6).numFmt =
        '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
      rowIndex += 1;
    }
  }
  sheet.columns = detailHeaders.map((header) => ({
    header,
    width: header === "Details" ? 48 : 18,
  }));
}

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
    if (!(await consumeVoucherRateLimit(actor.id.toHexString(), "EXPORT")))
      return NextResponse.json(
        { error: "Voucher export limit reached. Try again later." },
        { status: 429 },
      );
    const parsed = parseVoucherExportQuery(new URL(request.url));
    if (parsed.fromDate && parsed.toDate && parsed.fromDate > parsed.toDate)
      return NextResponse.json({ error: "Date range is invalid." }, { status: 400 });
    if (parsed.outletScope === "SINGLE" && !parsed.outletId)
      return NextResponse.json({ error: "Choose an outlet." }, { status: 400 });
    if (parsed.outletScope === "SELECTED" && !parsed.outletIds.length)
      return NextResponse.json({ error: "Select at least one outlet." }, { status: 400 });

    const db = await getDb();
    if (parsed.layout === "SEPARATE_VOUCHER_ZIP") {
      const count = await db
        .collection<VoucherDocument>("vouchers")
        .countDocuments(buildVoucherExportFilter(parsed));
      if (count > 200)
        return NextResponse.json(
          { error: "Per-voucher ZIP is limited to 200 vouchers per export." },
          { status: 400 },
        );
    }
    const vouchers = await db
      .collection<VoucherDocument>("vouchers")
      .find(buildVoucherExportFilter(parsed))
      .sort({ outletId: 1, voucherDate: 1, voucherNoNormalized: 1 })
      .toArray();
    const outletIds = [...new Map(vouchers.map((item) => [
      item.outletId.toHexString(),
      item.outletId,
    ])).values()];
    const userIds = [...new Map(vouchers.flatMap((item) => [
      [item.createdById.toHexString(), item.createdById] as const,
      ...(item.approvedById
        ? [[item.approvedById.toHexString(), item.approvedById] as const]
        : []),
    ])).values()];
    const [outlets, users] = await Promise.all([
      outletIds.length
        ? db.collection<OutletDocument>("outlets").find({ _id: { $in: outletIds } }).toArray()
        : Promise.resolve([] as OutletDocument[]),
      userIds.length
        ? db.collection<UserDocument>("users").find({ _id: { $in: userIds } }, { projection: { name: 1 } }).toArray()
        : Promise.resolve([] as UserDocument[]),
    ]);
    const outletById = new Map(outlets.map((item) => [item._id.toHexString(), item]));
    const userById = new Map(users.map((item) => [item._id.toHexString(), item]));
    let outputBuffer: Uint8Array;
    let contentType: string;
    const from = parsed.fromDate ?? "all-dates";
    const to = parsed.toDate ?? "all-dates";
    const scope =
      parsed.outletScope === "ALL"
        ? "ALL"
        : parsed.outletScope === "SINGLE"
          ? outletById.get(parsed.outletId!)?.code ?? "SELECTED"
          : "SELECTED";
    const stem = `MFW_Vouchers_${from}_to_${to}_${scope}`;
    let fileName: string;
    if (parsed.layout === "SEPARATE_OUTLET_ZIP") {
      const zip = new JSZip();
      for (const [id, group] of groupByOutlet(vouchers)) {
        const code = outletById.get(id)?.code ?? id;
        const workbook = buildWorkbook(group, outletById, userById, false);
        const buffer = await workbook.xlsx.writeBuffer();
        zip.file(
          `MFW_Vouchers_${safeSheetName(code)}_${from}_${to}.xlsx`,
          new Uint8Array(buffer as ArrayBuffer),
        );
      }
      outputBuffer = await zip.generateAsync({
        type: "uint8array",
        compression: "DEFLATE",
      });
      contentType = "application/zip";
      fileName = `MFW_Vouchers_by_outlet_${from}_to_${to}.zip`;
    } else if (parsed.layout === "SEPARATE_VOUCHER_ZIP") {
      const zip = new JSZip();
      for (const voucher of vouchers) {
        const code = outletById.get(voucher.outletId.toHexString())?.code ?? "OUTLET";
        const workbook = buildWorkbook([voucher], outletById, userById, false);
        const buffer = await workbook.xlsx.writeBuffer();
        const safeVoucherNo = voucher.voucherNo.replace(/[^A-Za-z0-9_-]/g, "_");
        zip.file(
          `MFW_Voucher_${safeSheetName(code)}_${safeVoucherNo}_${voucher.voucherDate}.xlsx`,
          new Uint8Array(buffer as ArrayBuffer),
        );
      }
      outputBuffer = await zip.generateAsync({
        type: "uint8array",
        compression: "DEFLATE",
      });
      contentType = "application/zip";
      fileName = `${stem}_per_voucher.zip`;
    } else {
      const workbook = buildWorkbook(
        vouchers,
        outletById,
        userById,
        parsed.layout === "OUTLET_WISE",
      );
      const buffer = await workbook.xlsx.writeBuffer();
      outputBuffer = new Uint8Array(buffer as ArrayBuffer);
      contentType =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `${stem}.xlsx`;
    }
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_EXPORTED",
      entityType: "voucher_export",
      entityId: new ObjectId().toHexString(),
      entityLabel: fileName,
      changes: {
        filters: {
          before: "",
          after: JSON.stringify({ ...parsed, rowCount: vouchers.length }),
        },
        rowCount: { before: 0, after: vouchers.length },
        layout: { before: "", after: parsed.layout },
      },
    });
    return new NextResponse(arrayBuffer(outputBuffer), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
