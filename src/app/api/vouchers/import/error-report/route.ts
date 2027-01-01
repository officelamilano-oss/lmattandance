import ExcelJS from "exceljs";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, assertSameOrigin, readJson } from "@/lib/http";
import { getActor } from "@/lib/permissions";
import { consumeVoucherRateLimit } from "@/lib/voucher-rate-limit";

const errorReportSchema = z.object({
  rows: z.array(
    z.object({
      row: z.number().int().positive(),
      sheet: z.string().min(1).max(40),
      outletCode: z.string().max(80),
      voucherNo: z.string().max(100),
      voucherDate: z.string().max(20),
      totalPaise: z.number().int().nonnegative(),
      errors: z.array(z.string().min(1).max(500)).min(1).max(30),
    }),
  ).min(1).max(2000),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes("voucher.import")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    if (!(await consumeVoucherRateLimit(actor.id.toHexString(), "IMPORT")))
      return NextResponse.json(
        { error: "Voucher import limit reached. Try again later." },
        { status: 429 },
      );

    const { rows } = errorReportSchema.parse(await readJson<unknown>(request));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Import Errors");
    sheet.addRow(["Sheet", "Row", "Outlet Code", "Voucher No", "Date", "Total (Rs.)", "Errors"]);
    sheet.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF254D46" },
      };
    });
    for (const row of rows) {
      sheet.addRow([
        row.sheet,
        row.row,
        row.outletCode,
        row.voucherNo,
        row.voucherDate,
        row.totalPaise / 100,
        row.errors.join(" "),
      ]);
    }
    sheet.columns = [
      { width: 18 },
      { width: 10 },
      { width: 18 },
      { width: 22 },
      { width: 16 },
      { width: 18 },
      { width: 72 },
    ];
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: 7 },
    };
    for (let row = 2; row <= sheet.rowCount; row += 1)
      sheet.getCell(row, 6).numFmt = "₹#,##0.00";
    const output = new Uint8Array(await workbook.xlsx.writeBuffer());
    const fileName = "MFW_Voucher_Import_Errors.xlsx";
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_IMPORT_ERROR_REPORT_DOWNLOADED",
      entityType: "voucher_import",
      entityId: new ObjectId().toHexString(),
      entityLabel: fileName,
      changes: {
        rowCount: { before: 0, after: rows.length },
      },
    });
    const buffer = new ArrayBuffer(output.byteLength);
    new Uint8Array(buffer).set(output);
    return new NextResponse(buffer, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
