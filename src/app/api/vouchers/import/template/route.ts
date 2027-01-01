import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { getActor } from "@/lib/permissions";
import { apiError } from "@/lib/http";

export async function GET() {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (
      actor.role !== "MAIN_ADMIN" ||
      !actor.permissions.includes("voucher.import")
    )
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const workbook = new ExcelJS.Workbook();
    const vouchers = workbook.addWorksheet("Vouchers");
    vouchers.addRow([
      "Outlet Code",
      "Voucher No",
      "Date",
      "Received From",
      "On Account Of",
      "Name",
      "Sum in Words Manual",
      "Received By",
      "Approved By Label",
    ]);
    const details = workbook.addWorksheet("Details");
    details.addRow(["Voucher No", "Outlet Code", "Details", "Amount"]);
    for (const sheet of [vouchers, details]) {
      sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      sheet.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF254D46" },
      };
      sheet.views = [{ state: "frozen", ySplit: 1 }];
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: sheet.columnCount },
      };
    }
    vouchers.columns = [
      { width: 18 }, { width: 18 }, { width: 16 }, { width: 28 },
      { width: 28 }, { width: 22 }, { width: 40 }, { width: 22 }, { width: 22 },
    ];
    details.columns = [{ width: 18 }, { width: 18 }, { width: 48 }, { width: 18 }];
    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":
          'attachment; filename="MFW_Voucher_Import_Template.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
