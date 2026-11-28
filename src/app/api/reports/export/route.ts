import ExcelJS from "exceljs";
import { ObjectId } from "mongodb";
import { connection, NextResponse } from "next/server";
import { getActor, assertOutletAccess } from "@/lib/permissions";
import { getDb } from "@/lib/mongodb";
import { apiError } from "@/lib/http";
import {
  calculateLoanInstallment,
  calculatePayroll,
  getLatestAttendanceEntries,
  getLatestAttendanceEntry,
} from "@/lib/payroll/calculate";
import { getNotMarkedDays } from "@/lib/payroll/not-marked-days";
import { expectedCompletionMonth } from "@/lib/payroll/loans";
import {
  getUniformReportItems,
  summarizeUniformDeductions,
  type UniformReportItem,
} from "@/lib/uniform-deductions";
import { formatExportDates } from "@/lib/reports/export-dates";
import {
  addEmployeeAdvanceSummaries,
  formatAdvanceDetails,
} from "@/lib/reports/advance-details";
import {
  getAttendanceExportColumns,
  getVisibleAttendanceExportHeaders,
} from "@/lib/reports/attendance-export-columns";
import { dateAfter, getIndiaMonth, getMonthDates } from "@/lib/payroll/dates";
import { dateOnlySchema, objectIdSchema } from "@/lib/validation/common";
import type {
  AdvanceDocument,
  AttendanceDayDocument,
  AttendanceStatus,
  AuditLogDocument,
  EmployeeDocument,
  LoanDocument,
  LoanInstallmentDocument,
  LoanTransactionDocument,
  SalaryRecordDocument,
  SalarySettings,
  UniformDeductionDocument,
  UniformItemDocument,
} from "@/lib/models";
import type { OutletSettingsDocument } from "@/lib/outlet-settings";
import { z } from "zod";

const querySchema = z.object({
  type: z.enum(["attendance", "salary", "employees", "advances", "audit", "away", "loans"]),
  format: z.enum(["xlsx", "csv"]).default("xlsx"),
  from: dateOnlySchema,
  to: dateOnlySchema,
  outletId: objectIdSchema.optional(),
  outletIds: z.array(objectIdSchema).max(100).optional(),
  employeeId: objectIdSchema.optional(),
  excludeColumns: z.array(z.string().max(120)).max(100).default([]),
});

type ExportRow = Record<string, string | number | boolean | null>;
const defaultSalaryRules: SalarySettings = {
  timezone: "Asia/Kolkata",
  defaultSalaryMethod: "FIXED_30_DAYS",
  workingDaysDivisor: 30,
  paidAbsences: 0,
  currency: "INR",
  advanceDeductionPolicy: "UNPAID_ONLY",
};

// Outlets shown separately from the MFW subtotal (match against lowercase outlet name)
const SEPARATE_OUTLET_KEYWORDS = ["shyamal", "krishna hospitality"];
const MAIN_GROUP_LABEL = "MFW";

// Only APPROVED advances are counted in totals
function advanceTotal(rows: ExportRow[]) {
  return Number(
    rows
      .filter((row) => row.Status === "APPROVED")
      .reduce(
        (sum, row) => sum + Number(row["Amount INR"] ?? 0),
        0,
      )
      .toFixed(2),
  );
}

function styleTotalRow(row: ExcelJS.Row, columnCount: number, strong = true) {
  for (let c = 1; c <= columnCount; c += 1) {
    const cell = row.getCell(c);
    cell.font = { bold: true, size: strong ? 12 : 11 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: strong ? "FFD9EAD3" : "FFE8EDE8" },
    };
    cell.border = thinBorder;
    if (typeof cell.value === "number") {
      cell.numFmt = '"₹"#,##0.00';
      cell.alignment = { vertical: "middle", horizontal: "right" };
    }
  }
}

function addAdvancesMasterSheet(
  workbook: ExcelJS.Workbook,
  items: Array<{ outlet: OutletSettingsDocument; rows: ExportRow[] }>,
  allItems: Array<{ outlet: OutletSettingsDocument; rows: ExportRow[] }>,
) {
  const sheet = workbook.addWorksheet(sheetName("Master", workbook));
  const headers = ["Outlet", "Outlet Name", ...emptyHeaders("advances")];
  sheet.addRow(headers);
  for (const { outlet, rows } of items)
    for (const row of rows)
      sheet.addRow(
        headers.map((header) =>
          header === "Outlet"
            ? outlet.code
            : header === "Outlet Name"
              ? outlet.name
              : safeCell(row[header]),
        ),
      );
  styleSheet(sheet, false);

  const totals = allItems.map(({ outlet, rows }) => ({
    name: outlet.name.toUpperCase(),
    total: advanceTotal(rows),
  }));
  const isSeparate = (name: string) =>
    SEPARATE_OUTLET_KEYWORDS.some((key) => name.toLowerCase().includes(key));
  const mainGroup = totals.filter((total) => !isSeparate(total.name));
  const separate = totals.filter((total) => isSeparate(total.name));
  const sum = (list: typeof totals) =>
    Number(list.reduce((total, item) => total + item.total, 0).toFixed(2));

  // Keep the summary beside the data table, separated by one blank column.
  const startCol = headers.length + 2;
  let rowIndex = 1;
  const writeLine = (
    label: string,
    amount: number | string,
    kind: "header" | "normal" | "subtotal" | "total" = "normal",
  ) => {
    const row = sheet.getRow(rowIndex++);
    const labelCell = row.getCell(startCol);
    const amountCell = row.getCell(startCol + 1);
    labelCell.value = label;
    amountCell.value = amount;
    for (const cell of [labelCell, amountCell]) {
      cell.border = thinBorder;
      cell.alignment = { vertical: "middle", horizontal: "left" };
      if (kind === "header") {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: HEADER_FILL },
        };
      } else if (kind === "subtotal" || kind === "total") {
        cell.font = { bold: true, size: kind === "total" ? 12 : 11 };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: {
            argb: kind === "total" ? "FFD9EAD3" : "FFE8EDE8",
          },
        };
      }
    }
    amountCell.alignment = {
      vertical: "middle",
      horizontal: kind === "header" ? "center" : "right",
    };
    if (typeof amount === "number") amountCell.numFmt = '"₹"#,##0.00';
  };

  writeLine("Outlet", "Total Advances INR", "header");
  for (const total of mainGroup) writeLine(total.name, total.total);
  if (separate.length) {
    writeLine(`${MAIN_GROUP_LABEL} TOTAL`, sum(mainGroup), "subtotal");
    for (const total of separate) writeLine(total.name, total.total);
  }
  writeLine("TOTAL", sum(totals), "total");

  sheet.getColumn(startCol).width = 26;
  sheet.getColumn(startCol + 1).width = 22;
  sheet.getColumn(startCol - 1).width = 4;
}

export async function GET(request: Request) {
  try {
    await connection();
    const actor = await getActor();
    if (!actor)
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    if (!actor.permissions.includes("reports.export"))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const url = new URL(request.url);
    const query = querySchema.parse({
      type: url.searchParams.get("type"),
      format: url.searchParams.get("format") ?? "xlsx",
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      outletId: url.searchParams.get("outletId") || undefined,
      outletIds: url.searchParams.getAll("outletIds").length
        ? url.searchParams.getAll("outletIds")
        : undefined,
      employeeId: url.searchParams.get("employeeId") || undefined,
      excludeColumns: url.searchParams.getAll("excludeColumns"),
    });
    const requestedOutletIds = query.outletIds?.length
      ? [...new Set(query.outletIds)]
      : query.outletId
        ? [query.outletId]
        : undefined;
    if (query.type === "loans" && actor.role !== "MAIN_ADMIN")
      return NextResponse.json(
        { error: "Loan export is restricted to MAIN_ADMIN." },
        { status: 403 },
      );
    if (query.from > query.to)
      return NextResponse.json(
        { error: "Start date must be on or before end date." },
        { status: 400 },
      );
    const span =
      (Date.parse(`${query.to}T00:00:00Z`) -
        Date.parse(`${query.from}T00:00:00Z`)) /
      86_400_000;
    if (query.type !== "away" && span > 366)
      return NextResponse.json(
        { error: "Export ranges are limited to 367 calendar days." },
        { status: 400 },
      );
    if (query.type === "away" && span > 36_525)
      return NextResponse.json(
        { error: "Who’s Away exports are limited to 100 years." },
        { status: 400 },
      );
    if (query.type === "audit" && !actor.permissions.includes("audit.read"))
      return NextResponse.json(
        { error: "Audit export requires audit access." },
        { status: 403 },
      );
    if (
      (query.type === "salary" || query.type === "loans") &&
      !actor.permissions.includes("salary.read")
    )
      return NextResponse.json(
        { error: "Salary export requires payroll access." },
        { status: 403 },
      );
    requestedOutletIds?.forEach((outletId) =>
      assertOutletAccess(actor, outletId),
    );
    const db = await getDb();
    const canReadSalary = actor.permissions.includes("salary.read");
    const excludedAttendanceColumns = new Set(
      query.type === "attendance" ? query.excludeColumns : [],
    );
    const uniformItems =
      query.type === "attendance" && canReadSalary
        ? getUniformReportItems(
            (await db
              .collection<UniformItemDocument>("uniform_items")
              .find({})
              .sort({ _id: 1 })
              .toArray()
            ).map((item) => ({ key: item._id, label: item.label })),
          )
        : [];
    const outlets = await db
      .collection<OutletSettingsDocument>("outlets")
      .find({
        ...(requestedOutletIds
          ? { _id: { $in: requestedOutletIds.map((id) => new ObjectId(id)) } }
          : actor.role === "MAIN_ADMIN"
            ? {}
            : { _id: { $in: actor.outletIds } }),
      })
      .sort({ sort_order: 1, code: 1 })
      .toArray();
    if (requestedOutletIds && outlets.length !== requestedOutletIds.length)
      throw new Error("NOT_FOUND");
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "La Milano Attendance Management System";
    workbook.created = new Date();
    workbook.subject = `${query.type} export ${query.from} to ${query.to}`;
    const byOutlet: Array<{
      outlet: OutletSettingsDocument;
      rows: ExportRow[];
    }> = [];
    for (const outlet of outlets)
      byOutlet.push({
        outlet,
        rows: await getRows(
          query.type,
          query.from,
          query.to,
          outlet,
          db,
          query.employeeId,
          canReadSalary,
          uniformItems,
        ),
      });
    if (query.type === "advances")
      for (const item of byOutlet) {
        const rows =
          query.format === "xlsx"
            ? item.rows.filter((row) => row.Status === "APPROVED")
            : item.rows;
        item.rows = addEmployeeAdvanceSummaries(rows);
      }
    const globalAuditRows: ExportRow[] =
      query.type === "audit" && actor.role === "MAIN_ADMIN" && !requestedOutletIds
        ? (
            await db
              .collection<AuditLogDocument>("auditLogs")
              .find({
                outletId: { $exists: false },
                at: {
                  $gte: new Date(`${query.from}T00:00:00.000Z`),
                  $lte: new Date(`${query.to}T23:59:59.999Z`),
                },
              })
              .sort({ at: 1 })
              .toArray()
          ).map((log) => ({
            Timestamp: log.at.toISOString(),
            Actor: log.actorEmail,
            Action: log.action,
            Entity: log.entityType,
            "Entity ID": log.entityId,
            Reason: log.reason ?? "",
          }))
        : [];

    if (query.format === "csv") {
      const rows: ExportRow[] = byOutlet.flatMap(({ outlet, rows }) =>
        rows.map((row) => ({ "Outlet Name": outlet.name, ...row })),
      );
      if (query.type === "attendance" && rows.length)
        rows.push({ "Outlet Name": "TOTAL", ...sumExportRows(rows) });
      if (globalAuditRows.length)
        rows.push(
          ...globalAuditRows.map((row) => ({
            "Outlet Name": "GLOBAL",
            ...row,
          })),
        );
      const headers =
        query.type === "attendance"
          ? getVisibleAttendanceExportHeaders(
              rows,
              ["Outlet Name", ...emptyHeaders(query.type, canReadSalary, uniformItems)],
              excludedAttendanceColumns,
            )
          : rows.length
            ? [...new Set(rows.flatMap((row) => Object.keys(row)))]
            : emptyHeaders(query.type, canReadSalary, uniformItems);
      const csv = [
        headers.map(csvCell).join(","),
        ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(",")),
      ].join("\r\n");
      const filename = `la-milano-${query.type}-${query.from}-to-${query.to}.csv`;
      return new NextResponse(`\uFEFF${csv}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const salaryAllowed = canReadSalary;
    // Sirf data wale outlets ke sheets banao (warna pehli sheet khali dikhti hai).
    // Agar kisi outlet me data nahi hai to sab khali hone par sirf ek sheet banegi.
    const outletsWithData = byOutlet.filter((item) => item.rows.length > 0);
    const outletsToWrite = outletsWithData.length
      ? outletsWithData
      : byOutlet.slice(0, 1);
    if (query.type === "advances" && outletsWithData.length > 1)
      addAdvancesMasterSheet(workbook, outletsWithData, byOutlet);

    for (const item of outletsToWrite) {
      const sheet = workbook.addWorksheet(
        sheetName(`${item.outlet.code} ${item.outlet.name}`, workbook),
      );
      const headers =
        query.type === "attendance"
          ? getVisibleAttendanceExportHeaders(
              item.rows,
              emptyHeaders(query.type, salaryAllowed, uniformItems),
              excludedAttendanceColumns,
            )
          : item.rows.length
            ? [...new Set(item.rows.flatMap((row) => Object.keys(row)))]
            : emptyHeaders(query.type, salaryAllowed, uniformItems);
      sheet.addRow(headers);
      for (const row of item.rows)
        sheet.addRow(headers.map((header) => safeCell(row[header])));
      if (query.type === "attendance" && item.rows.length) {
        const totals = sumExportRows(item.rows);
        const totalRow = sheet.addRow(
          headers.map((header) => safeCell(totals[header])),
        );
        totalRow.font = { bold: true };
        totalRow.eachCell((cell) => {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFE8EDE8" },
          };
        });
      }
      styleSheet(sheet, item.rows.length === 0);
      if (query.type === "advances" && item.rows.length) {
        const employeeCol = headers.indexOf("Employee");
        const totalCol = headers.indexOf("Total Advances INR");
        const values: Array<string | number | null> = headers.map(() => null);
        values[employeeCol] = "TOTAL ADVANCES FOR THIS OUTLET";
        values[totalCol] = advanceTotal(item.rows);
        const totalRow = sheet.addRow(values);
        styleTotalRow(totalRow, headers.length, true);
      }
    }
    if (globalAuditRows.length) {
      const sheet = workbook.addWorksheet(sheetName("Global audit", workbook));
      const headers = Object.keys(globalAuditRows[0]);
      sheet.addRow(headers);
      for (const row of globalAuditRows)
        sheet.addRow(headers.map((header) => safeCell(row[header])));
      styleSheet(sheet, false);
    }
    // Zero worksheets wali workbook Excel me corrupt/blank khulti hai.
    if (workbook.worksheets.length === 0) {
      const sheet = workbook.addWorksheet("No data");
      const headers =
        query.type === "attendance"
          ? getVisibleAttendanceExportHeaders(
              [],
              emptyHeaders(query.type, salaryAllowed, uniformItems),
              excludedAttendanceColumns,
            )
          : emptyHeaders(query.type, salaryAllowed, uniformItems);
      sheet.addRow(headers);
      styleSheet(sheet, true);
    }
    for (const sheet of workbook.worksheets)
      sheet.eachRow((row, rowNumber) => {
        row.height = rowNumber === 1 ? 28 : 20;
        if (rowNumber > 1)
          row.eachCell({ includeEmpty: true }, (cell) => {
            cell.alignment = {
              ...(cell.alignment ?? {}),
              wrapText: false,
            };
          });
      });
    workbook.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `la-milano-${query.type}-${query.from}-to-${query.to}.xlsx`;
    return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

async function getRows(
  type: string,
  from: string,
  to: string,
  outlet: OutletSettingsDocument,
  db: Awaited<ReturnType<typeof getDb>>,
  employeeId?: string,
  canReadSalary = false,
  configuredUniformItems: UniformReportItem[] = [],
): Promise<ExportRow[]> {
  const employees = await db
    .collection<EmployeeDocument>("employees")
    .find({
      outletId: outlet._id,
      ...(employeeId ? { _id: new ObjectId(employeeId) } : {}),
    })
    .toArray();
  const employeeById = new Map(
    employees.map((employee) => [employee._id.toHexString(), employee]),
  );
  if (type === "loans") {
    const loanQuery = {
      outletId: outlet._id,
      ...(employeeId ? { employeeId: new ObjectId(employeeId) } : {}),
    };
    const loans = await db
      .collection<LoanDocument>("loans")
      .find(loanQuery)
      .sort({ createdAt: 1, _id: 1 })
      .toArray();
    const loanIds = loans.map((loan) => loan._id);
    if (!loanIds.length) return [];
    const cutoffMonth = to.slice(0, 7);
    const [installments, transactions] = await Promise.all([
      db
        .collection<LoanInstallmentDocument>("loanInstallments")
        .find({ loanId: { $in: loanIds }, payrollMonth: { $lte: cutoffMonth } })
        .toArray(),
      db
        .collection<LoanTransactionDocument>("loanTransactions")
        .find({ loanId: { $in: loanIds }, transactionDate: { $lte: to } })
        .toArray(),
    ]);
    return loans.map((loan) => {
      const employee = employeeById.get(loan.employeeId.toHexString());
      const loanInstallments = installments.filter((entry) =>
        entry.loanId.equals(loan._id),
      );
      const loanTransactions = transactions.filter((entry) =>
        entry.loanId.equals(loan._id),
      );
      const events = [
        ...loanInstallments
          .filter((entry) => entry.status === "POSTED")
          .map((entry) => ({
            date: `${entry.payrollMonth}-31`,
            createdAt: entry.createdAt,
            delta: -entry.actualDeduction,
          })),
        ...loanTransactions.map((entry) => ({
          date: entry.transactionDate,
          createdAt: entry.createdAt,
          delta: entry.balanceAfter - entry.balanceBefore,
        })),
      ].sort(
        (left, right) =>
          left.date.localeCompare(right.date) ||
          left.createdAt.getTime() - right.createdAt.getTime(),
      );
      let closingBalance =
        events.length > 0
          ? loan.totalAmount
          : loan.outstandingAmount;
      for (const event of events)
        closingBalance = Math.max(
          0,
          Number((closingBalance + event.delta).toFixed(2)),
        );
      const currentInstallment = loanInstallments.find(
        (entry) => entry.payrollMonth === cutoffMonth,
      );
      const termsStart =
        loan.deductionStartMonth ?? loan.createdAt.toISOString().slice(0, 7);
      const scheduled =
        currentInstallment?.scheduledDeduction ??
        (cutoffMonth >= termsStart && loan.status !== "PAUSED"
          ? calculateLoanInstallment(
              [{ ...loan, outstandingAmount: closingBalance }],
              cutoffMonth,
            )
          : 0);
      return {
        "Employee Code": employee?.employeeCode ?? "",
        Employee: employee?.fullName ?? "",
        Outlet: outlet.code,
        "Payroll Month": cutoffMonth,
        "Original Loan INR": loan.totalAmount,
        "Remaining Balance INR": closingBalance,
        "Total Repaid INR": loan.repaidAmount ?? Math.max(0, loan.totalAmount - closingBalance),
        "Scheduled Deduction INR": scheduled,
        "Actual Deduction INR": currentInstallment?.actualDeduction ?? 0,
        "Installment Status":
          currentInstallment?.status ??
          (loan.status === "PAUSED"
            ? "PAUSED"
            : loan.status === "COMPLETED" || closingBalance <= 0
              ? "COMPLETED"
              : scheduled > 0
                ? "SCHEDULED"
                : "NOT_DUE"),
        "Expected Completion Month":
          closingBalance > 0 && loan.monthlyDeductionAmount
            ? expectedCompletionMonth({
                balance: closingBalance,
                monthlyDeductionAmount: loan.monthlyDeductionAmount,
                startMonth:
                  cutoffMonth > termsStart ? cutoffMonth : termsStart,
              }) ?? ""
            : "",
        Status: loan.status ?? (closingBalance > 0 ? "ACTIVE" : "COMPLETED"),
        Notes: loan.notes,
      };
    });
  }
  if (type === "employees")
    return employees.map((employee) => ({
      Code: employee.employeeCode,
      Name: employee.fullName,
      Designation: employee.designation,
      "Employment Type":
        employee.employmentType === "PART_TIME" ? "Part-time" : "Full-time",
      Mobile: employee.mobile ?? null,
      "Date Joined": employee.dateOfJoining,
      "Base Salary INR": employee.monthlyBaseSalary,
      "Salary Method": "Fixed 30-day",
      "PF Enabled": employee.pfEnabled ? "Yes" : "No",
      "Employee PF %": employee.employeePfPercent ?? 0,
      "Employer PF %": employee.employerPfPercent ?? 0,
      "ESI Enabled": employee.esiEnabled ? "Yes" : "No",
      "Employee ESI %": employee.esiEnabled ? employee.esiPercent ?? 0.75 : 0,
      Active: employee.active ? "Yes" : "No",
    }));
  if (type === "away") {
    const days = await db
      .collection<AttendanceDayDocument>("attendance")
      .find({
        outletId: outlet._id,
        date: { $gte: from, $lte: to },
        status: "SUBMITTED",
        "entries.status": { $in: ["A", "HD"] },
      })
      .sort({ date: -1 })
      .toArray();
    const rows: ExportRow[] = [];
    for (const day of days) {
      for (const entry of getLatestAttendanceEntries(day.entries, {
        outletId: day.outletId.toHexString(),
        date: day.date,
      })) {
        if (entry.status !== "A" && entry.status !== "HD") continue;
        const employee = employeeById.get(entry.employeeId.toHexString());
        if (
          !employee ||
          day.date < employee.dateOfJoining ||
          (employee.deactivatedAt && day.date > employee.deactivatedAt)
        )
          continue;
        rows.push({
          Employee: employee.fullName,
          "Employee Code": employee.employeeCode,
          Outlet: outlet.code,
          Date: day.date,
          Status: entry.status === "A" ? "Absent" : "Half-day",
        });
      }
    }
    return rows;
  }
  if (type === "attendance") {
    const days = await db
      .collection<AttendanceDayDocument>("attendance")
      .find({ outletId: outlet._id, date: { $gte: from, $lte: to } })
      .sort({ date: 1 })
      .toArray();
    const dayByDate = new Map(days.map((day) => [day.date, day]));
    const salaryRules = {
      ...defaultSalaryRules,
      ...(await db
        .collection<SalarySettings & { _id: string }>("settings")
        .findOne({ _id: "payroll" })),
    };
    const employeeIds = employees.map((employee) => employee._id);
    const [
      advances,
      salaryRecords,
      loans,
      loanInstallments,
      uniformDeductions,
    ] = canReadSalary
      ? await Promise.all([
          db
            .collection<AdvanceDocument>("advances")
            .find({
              employeeId: { $in: employeeIds },
              outletId: outlet._id,
              status: "APPROVED",
              date: { $gte: from, $lte: to },
            })
            .toArray(),
          db
            .collection<SalaryRecordDocument>("salaryRecords")
            .find({
              employeeId: { $in: employeeIds },
              outletId: outlet._id,
              month: {
                $gte: from.slice(0, 7),
                $lte: to.slice(0, 7),
              },
            })
            .toArray(),
          db
            .collection<LoanDocument>("loans")
            .find({
              employeeId: { $in: employeeIds },
              outletId: outlet._id,
            })
            .toArray(),
          db
            .collection<LoanInstallmentDocument>("loanInstallments")
            .find({
              employeeId: { $in: employeeIds },
              outletId: outlet._id,
              payrollMonth: {
                $gte: from.slice(0, 7),
                $lte: to.slice(0, 7),
              },
            })
            .toArray(),
          db
            .collection<UniformDeductionDocument>(
              "employee_uniform_deductions",
            )
            .find({
              employeeId: { $in: employeeIds },
              outletId: outlet._id,
              status: { $in: ["SCHEDULED", "APPLIED"] },
              deductionMonth: { $gte: from.slice(0, 7) },
            })
            .toArray(),
        ])
      : [[], [], [], [], []];
    const advancesByEmployee = new Map<string, AdvanceDocument[]>();
    for (const advance of advances) {
      const key = advance.employeeId.toHexString();
      advancesByEmployee.set(key, [
        ...(advancesByEmployee.get(key) ?? []),
        advance,
      ]);
    }
    const payrollByEmployeeMonth = new Map(
      salaryRecords.map((record) => [
        `${record.employeeId.toHexString()}:${record.month}`,
        record,
      ]),
    );
    const loansByEmployee = new Map<string, LoanDocument[]>();
    for (const loan of loans) {
      const key = loan.employeeId.toHexString();
      loansByEmployee.set(key, [
        ...(loansByEmployee.get(key) ?? []),
        loan,
      ]);
    }
    const installmentsByEmployeeMonth = new Map<
      string,
      LoanInstallmentDocument[]
    >();
    for (const installment of loanInstallments) {
      const key = `${installment.employeeId.toHexString()}:${installment.payrollMonth}`;
      installmentsByEmployeeMonth.set(key, [
        ...(installmentsByEmployeeMonth.get(key) ?? []),
        installment,
      ]);
    }
    const uniformDeductionsByEmployee = new Map<
      string,
      UniformDeductionDocument[]
    >();
    for (const deduction of uniformDeductions) {
      const key = deduction.employeeId.toHexString();
      uniformDeductionsByEmployee.set(key, [
        ...(uniformDeductionsByEmployee.get(key) ?? []),
        deduction,
      ]);
    }
    const uniformItems = getUniformReportItems(
      configuredUniformItems,
      uniformDeductions.map((entry) => entry.item),
    );
    return Promise.all(employees.map(async (employee) => {
      const start =
        employee.dateOfJoining > from ? employee.dateOfJoining : from;
      const end =
        employee.deactivatedAt && employee.deactivatedAt < to
          ? employee.deactivatedAt
          : to;
      const statusDates: Record<AttendanceStatus, string[]> = {
        P: [],
        A: [],
        HD: [],
        WO: [],
      };
      const missingDates: string[] = [];
      const unsubmittedDates: string[] = [];
      const monthCounts = new Map<
        string,
        {
          counts: Record<AttendanceStatus, number>;
          eligibleDays: number;
          complete: boolean;
        }
      >();
      if (start <= end) {
        for (let date = start; date <= end; date = dateAfter(date, 1)) {
          const month = date.slice(0, 7);
          let monthData = monthCounts.get(month);
          if (!monthData) {
            monthData = {
              counts: { P: 0, A: 0, HD: 0, WO: 0 },
              eligibleDays: 0,
              complete: true,
            };
            monthCounts.set(month, monthData);
          }
          monthData.eligibleDays += 1;
          const day = dayByDate.get(date);
          const entry = day
            ? getLatestAttendanceEntry(
                day.entries,
                employee._id.toHexString(),
                { outletId: employee.outletId.toHexString(), date },
              )
            : undefined;
          if (!day || !entry) {
            missingDates.push(date);
            monthData.complete = false;
            continue;
          }
          statusDates[entry.status].push(date);
          if (day.status !== "SUBMITTED") {
            unsubmittedDates.push(date);
            monthData.complete = false;
            continue;
          }
          monthData.counts[entry.status] += 1;
        }
      }
      const counts = {
        P: statusDates.P.length,
        A: statusDates.A.length,
        HD: statusDates.HD.length,
        WO: statusDates.WO.length,
      };
      const result: ExportRow = {
        Outlet: outlet.code,
        "Employee Code": employee.employeeCode,
        Employee: employee.fullName,
        Designation: employee.designation,
        Present: counts.P,
        Absent: counts.A,
        "Half Days": counts.HD,
        "Week Offs": counts.WO,
        "Attendance Filled Days":
          counts.P + counts.A + counts.HD + counts.WO,
        "Not Marked": 0,
        "Allowed Week Off": 0,
        "Total Equivalent Days": 0,
        "Chargeable Days": 0,
        "Attendance Deduction INR": 0,
        "Not Marked Deduction INR": 0,
        "Used / Allowed (Days)": "0 of 0",
        "Present Dates": statusDates.P.join(", "),
        "Absent Dates": statusDates.A.join(", "),
        "Half Day Dates": statusDates.HD.join(", "),
        "Week Off Dates": statusDates.WO.join(", "),
        "Missing Dates": missingDates.join(", "),
        "Unsubmitted Dates": unsubmittedDates.join(", "),
      };
      if (canReadSalary) {
        const uniformSummary = summarizeUniformDeductions(
          uniformDeductionsByEmployee.get(employee._id.toHexString()) ?? [],
          from.slice(0, 7),
          to.slice(0, 7),
        );
        let dailyRate = 0;
        let payableDayUnits = 0;
        let grossEarnings = 0;
        let advanceDeduction = 0;
        let employeeEsi = 0;
        let employeePf = 0;
        let employerPf = 0;
        let loanDeduction = 0;
        let otherDeductions = 0;
        let netPayable = 0;
        let notMarkedDaysTotal = 0;
        let allowedWeekOffTotal = 0;
        let totalEquivalentDaysTotal = 0;
        let chargeableDaysTotal = 0;
        let attendanceDeductionTotal = 0;
        let notMarkedDeductionTotal = 0;
        let allowanceConsumedTotal = 0;
        for (const [month, monthDayCounts] of monthCounts) {
          const { daysInMonth } = getMonthDates(month);
          const saved = payrollByEmployeeMonth.get(
            `${employee._id.toHexString()}:${month}`,
          );
          const fullMonthSelected =
            from <= `${month}-01` &&
            to >= `${month}-${String(daysInMonth).padStart(2, "0")}`;
          if (saved && fullMonthSelected) {
            dailyRate = Number(saved.calculation.dailyRate ?? dailyRate);
            payableDayUnits += Number(
              saved.calculation.payableDayUnits ?? 0,
            );
            grossEarnings += Number(saved.calculation.grossEarnings ?? 0);
            advanceDeduction += Number(saved.calculation.advances ?? 0);
            employeeEsi += Number(saved.calculation.esi ?? 0);
            employeePf += Number(saved.calculation.employeePf ?? 0);
            employerPf += Number(saved.calculation.employerPf ?? 0);
            loanDeduction += Number(saved.calculation.loanDeduction ?? 0);
            otherDeductions += Number(
              saved.calculation.otherDeductions ?? 0,
            );
            netPayable += Number(saved.calculation.netPayable ?? 0);
            notMarkedDaysTotal += Number(saved.calculation.notMarkedDays ?? 0);
            allowedWeekOffTotal += Number(
              saved.calculation.allowedWeekOff ??
                outlet.weekly_off_count ??
                3,
            );
            totalEquivalentDaysTotal += Number(saved.calculation.totalEquivalentDays ?? 0);
            chargeableDaysTotal += Number(saved.calculation.chargeableDays ?? 0);
            attendanceDeductionTotal += Number(saved.calculation.attendanceDeduction ?? 0);
            notMarkedDeductionTotal += Number(saved.calculation.notMarkedDeduction ?? 0);
            allowanceConsumedTotal += Number(saved.calculation.allowanceConsumed ?? 0);
            continue;
          }
          const advanceAmount = (advancesByEmployee.get(
            employee._id.toHexString(),
          ) ?? [])
            .filter((advance) => advance.date.startsWith(`${month}-`))
            .reduce((sum, advance) => sum + advance.amount, 0);
          const monthLoans =
            loansByEmployee.get(employee._id.toHexString()) ?? [];
          const monthInstallments =
            installmentsByEmployeeMonth.get(
              `${employee._id.toHexString()}:${month}`,
            ) ?? [];
          const installmentLoanIds = new Set(
            monthInstallments.map((installment) =>
              installment.loanId.toHexString(),
            ),
          );
          const ledgerLoanDeduction = monthInstallments.reduce(
            (sum, installment) =>
              sum +
              (installment.status === "POSTED"
                ? installment.actualDeduction
                : installment.status === "SCHEDULED"
                  ? installment.scheduledDeduction
                  : 0),
            0,
          );
          const currentMonthLoanSchedule =
            month === getIndiaMonth()
              ? calculateLoanInstallment(
                  monthLoans.filter(
                    (loan) =>
                      !installmentLoanIds.has(loan._id.toHexString()),
                  ),
                  month,
                )
              : 0;
          const loanDeductionForMonth =
            ledgerLoanDeduction + currentMonthLoanSchedule;
          const notMarkedDays = await getNotMarkedDays(
            employee,
            month,
            to < `${month}-${String(daysInMonth).padStart(2, "0")}`
              ? to
              : `${month}-${String(daysInMonth).padStart(2, "0")}`,
            from > `${month}-01` ? from : `${month}-01`,
          );
          const monthUniformDeduction = (
            uniformDeductionsByEmployee.get(employee._id.toHexString()) ?? []
          )
            .filter((entry) => entry.deductionMonth === month)
            .reduce((sum, entry) => sum + entry.amount, 0);
          const calculation = calculatePayroll({
            monthlyBaseSalary: employee.monthlyBaseSalary,
            salaryMethod: "FIXED_30_DAYS",
            daysInMonth,
            workingDaysDivisor: 30,
            presentDays: monthDayCounts.counts.P,
            absentDays: monthDayCounts.counts.A,
            halfDays: monthDayCounts.counts.HD,
            weekOffs: monthDayCounts.counts.WO,
            allowedWeekOff: outlet.weekly_off_count ?? 3,
            paidAbsences: salaryRules.paidAbsences,
            notMarkedDays,
            settleMonthlySalary:
              fullMonthSelected && monthDayCounts.complete,
            salaryEntitlementDays:
              fullMonthSelected &&
              employee.dateOfJoining <= `${month}-01` &&
              (!employee.deactivatedAt ||
                employee.deactivatedAt >=
                  `${month}-${String(daysInMonth).padStart(2, "0")}`)
                ? 30
                : monthDayCounts.eligibleDays,
            advances: advanceAmount,
            loanDeduction: loanDeductionForMonth,
            overtime: 0,
            allowances: 0,
            otherDeductions: 0,
            uniformDeductions: monthUniformDeduction,
            pfEnabled: employee.pfEnabled,
            employeePfPercent: employee.employeePfPercent,
            employerPfPercent: employee.employerPfPercent,
            esiEnabled: employee.esiEnabled ?? false,
            esiPercent: employee.esiPercent ?? 0.75,
          });
          dailyRate = calculation.dailyRate;
          payableDayUnits += calculation.payableDayUnits;
          grossEarnings += calculation.grossEarnings;
          advanceDeduction += calculation.advances;
          employeeEsi += calculation.esi;
          employeePf += calculation.employeePf;
          employerPf += calculation.employerPf;
          loanDeduction += calculation.loanDeduction;
          otherDeductions += calculation.otherDeductions;
          notMarkedDaysTotal += calculation.notMarkedDays;
          allowedWeekOffTotal += calculation.allowedWeekOff;
          totalEquivalentDaysTotal += calculation.totalEquivalentDays;
          chargeableDaysTotal += calculation.chargeableDays;
          attendanceDeductionTotal += calculation.attendanceDeduction;
          notMarkedDeductionTotal += calculation.notMarkedDeduction;
          allowanceConsumedTotal += calculation.allowanceConsumed;
          netPayable += calculation.netPayable;
        }
        result["Not Marked"] = notMarkedDaysTotal;
        result["Allowed Week Off"] = allowedWeekOffTotal;
        result["Total Equivalent Days"] = totalEquivalentDaysTotal;
        result["Chargeable Days"] = chargeableDaysTotal;
        result["Attendance Deduction INR"] = attendanceDeductionTotal;
        result["Not Marked Deduction INR"] = notMarkedDeductionTotal;
        result["Used / Allowed (Days)"] =
          `${allowanceConsumedTotal} of ${allowedWeekOffTotal}`;
        result["Fixed Monthly Salary INR"] = employee.monthlyBaseSalary;
        result["Salary per Paid Day INR"] = dailyRate;
        result["Paid Attendance Days"] = payableDayUnits;
        result["Attendance Salary Before Deductions INR"] = grossEarnings;
        const employeeAdvances =
          advancesByEmployee.get(employee._id.toHexString()) ?? [];
        result["Advance Details (Date / Amount INR)"] =
          formatAdvanceDetails(employeeAdvances);
        result["Total Advances INR"] = employeeAdvances.reduce(
          (sum, advance) => sum + advance.amount,
          0,
        );
        result["Advance Deduction INR"] = advanceDeduction;
        result["Employee ESI INR"] = employeeEsi;
        result["Employee PF INR"] = employeePf;
        result["Employer PF INR"] = employerPf;
        result["Loan Deduction INR"] = loanDeduction;
        result["Other Deductions INR"] = otherDeductions;
        for (const item of uniformItems)
          result[uniformColumnName(item)] =
            uniformSummary.byItem[item.key] ?? 0;
        result["Total Uniform Deduction INR"] = uniformSummary.total;
        result["Remaining Uniform Balance INR"] = uniformSummary.remaining;
        result["Net Payable INR"] = netPayable;
      }
      return result;
    }));
  }
  if (type === "salary") {
    const fromMonth = from.slice(0, 7);
    const toMonth = to.slice(0, 7);
    const records = await db
      .collection<SalaryRecordDocument>("salaryRecords")
      .find({ outletId: outlet._id, month: { $gte: fromMonth, $lte: toMonth } })
      .sort({ month: 1 })
      .toArray();
    const generatedEmployeeIds = new Set(
      records.map((record) => record.employeeId.toHexString()),
    );
    const monthEnd = `${toMonth}-${String(getMonthDates(toMonth).daysInMonth).padStart(2, "0")}`;
    const monthStart = `${fromMonth}-01`;
    const attendanceDays = await db
      .collection<AttendanceDayDocument>("attendance")
      .find({
        outletId: outlet._id,
        date: { $gte: monthStart, $lte: monthEnd },
        status: "SUBMITTED",
      })
      .toArray();
    const countsByEmployee = new Map<
      string,
      { P: number; A: number; HD: number; WO: number }
    >();
    for (const day of attendanceDays) {
      for (const entry of getLatestAttendanceEntries(day.entries, {
        outletId: day.outletId.toHexString(),
        date: day.date,
      })) {
        const employeeId = entry.employeeId.toHexString();
        const employee = employeeById.get(employeeId);
        if (
          !employee ||
          day.date < employee.dateOfJoining ||
          (employee.deactivatedAt && day.date > employee.deactivatedAt)
        )
          continue;
        const counts = countsByEmployee.get(employeeId) ?? {
          P: 0,
          A: 0,
          HD: 0,
          WO: 0,
        };
        counts[entry.status] += 1;
        countsByEmployee.set(employeeId, counts);
      }
    }
    const payrollRecordIds = records.map((record) => record._id);
    const [payrollAdvances, unclaimedAdvances] = await Promise.all([
      payrollRecordIds.length
        ? db
            .collection<AdvanceDocument>("advances")
            .find({
              outletId: outlet._id,
              status: "APPROVED",
              payrollRecordId: { $in: payrollRecordIds },
            })
            .toArray()
        : Promise.resolve([]),
      db
        .collection<AdvanceDocument>("advances")
        .find({
          outletId: outlet._id,
          status: "APPROVED",
          date: { $gte: monthStart, $lte: monthEnd },
          payrollRecordId: { $exists: false },
        })
        .toArray(),
    ]);
    const advancesByEmployee = new Map<string, number>();
    const unclaimedAdvancesByEmployee = new Map<string, AdvanceDocument[]>();
    for (const advance of unclaimedAdvances) {
      const employeeId = advance.employeeId.toHexString();
      advancesByEmployee.set(
        employeeId,
        (advancesByEmployee.get(employeeId) ?? 0) + advance.amount,
      );
      unclaimedAdvancesByEmployee.set(employeeId, [
        ...(unclaimedAdvancesByEmployee.get(employeeId) ?? []),
        advance,
      ]);
    }
    const advancesByPayrollRecord = new Map<string, AdvanceDocument[]>();
    for (const advance of payrollAdvances) {
      if (!advance.payrollRecordId) continue;
      const payrollRecordId = advance.payrollRecordId.toHexString();
      advancesByPayrollRecord.set(payrollRecordId, [
        ...(advancesByPayrollRecord.get(payrollRecordId) ?? []),
        advance,
      ]);
    }
    return [
      ...records.map((record) => {
        const employee = employeeById.get(record.employeeId.toHexString());
        const present = Number(record.calculation.presentDays ?? 0);
        const absent = Number(record.calculation.absentDays ?? 0);
        const halfDays = Number(record.calculation.halfDays ?? 0);
        const weekOffs = Number(record.calculation.weekOffs ?? 0);
        return {
          Month: record.month,
          "Outlet Code": outlet.code,
          "Employee Code": employee?.employeeCode ?? "Unknown",
          Employee: employee?.fullName ?? "Unknown",
          Designation: employee?.designation ?? "",
          Period:
            record.periodStart && record.periodEnd
              ? `${record.periodStart} - ${record.periodEnd}`
              : "Full month",
          "Days P / A / HD / WO": `${present} / ${absent} / ${halfDays} / ${weekOffs}`,
          "Days filled": present + absent + halfDays + weekOffs,
          "Not Marked": Number(record.calculation.notMarkedDays ?? 0),
          "Allowed Week Off": Number(
            record.calculation.allowedWeekOff ??
              outlet.weekly_off_count ??
              3,
          ),
          "Total Equivalent Days": Number(record.calculation.totalEquivalentDays ?? 0),
          "Chargeable Days": Number(record.calculation.chargeableDays ?? 0),
          "Attendance Deduction INR": Number(record.calculation.attendanceDeduction ?? 0),
          "Not Marked Deduction INR": Number(record.calculation.notMarkedDeduction ?? 0),
          "Used / Allowed (Days)": `${Number(record.calculation.allowanceConsumed ?? 0)} of ${Number(record.calculation.allowedWeekOff ?? 3)}`,
          "Monthly base salary INR": employee?.monthlyBaseSalary ?? 0,
          "Gross INR": Number(record.calculation.grossEarnings ?? 0),
          "Advance Details (Date / Amount INR)": formatAdvanceDetails(
            (advancesByPayrollRecord.get(record._id.toHexString()) ?? []).map(
              (advance) => ({ date: advance.date, amount: advance.amount }),
            ),
          ),
          "Total Advances INR": Number(record.calculation.advances ?? 0),
          "Employee ESI INR": Number(record.calculation.esi ?? 0),
          "Employee PF (deduction) INR": Number(
            record.calculation.employeePf ?? 0,
          ),
          "Employer PF (tracked) INR": Number(
            record.calculation.employerPf ?? 0,
          ),
          "Loan deduction INR": Number(record.calculation.loanDeduction ?? 0),
          "Net payable INR": Number(record.calculation.netPayable ?? 0),
          Status: record.status,
        };
      }),
      ...(fromMonth === toMonth
        ? employees
            .filter(
              (employee) =>
                employee.dateOfJoining <= monthEnd &&
                (!employee.deactivatedAt ||
                  employee.deactivatedAt >= monthStart) &&
                !generatedEmployeeIds.has(employee._id.toHexString()),
            )
            .map((employee) => {
          const counts = countsByEmployee.get(employee._id.toHexString()) ?? {
            P: 0,
            A: 0,
            HD: 0,
            WO: 0,
          };
          return {
            Month: fromMonth,
            "Outlet Code": outlet.code,
            "Employee Code": employee.employeeCode,
            Employee: employee.fullName,
            Designation: employee.designation,
            Period: "",
            "Days P / A / HD / WO": `${counts.P} / ${counts.A} / ${counts.HD} / ${counts.WO}`,
            "Days filled": counts.P + counts.A + counts.HD + counts.WO,
            "Not Marked": "",
            "Allowed Week Off": outlet.weekly_off_count ?? 3,
            "Total Equivalent Days": "",
            "Chargeable Days": "",
            "Attendance Deduction INR": "",
            "Not Marked Deduction INR": "",
            "Used / Allowed (Days)": "",
            "Monthly base salary INR": employee.monthlyBaseSalary,
            "Gross INR": "",
            "Advance Details (Date / Amount INR)":
              formatAdvanceDetails(
                unclaimedAdvancesByEmployee.get(
                  employee._id.toHexString(),
                ) ?? [],
              ),
            "Total Advances INR":
              advancesByEmployee.get(employee._id.toHexString()) ?? 0,
            "Employee ESI INR": 0,
            "Employee PF (deduction) INR": 0,
            "Employer PF (tracked) INR": 0,
            "Loan deduction INR": 0,
            "Net payable INR": "",
            Status: "Not generated",
          };
            })
        : []),
    ];
  }
  if (type === "advances") {
    const advances = await db
      .collection<AdvanceDocument>("advances")
      .find({
        outletId: outlet._id,
        date: { $gte: from, $lte: to },
      })
      .sort({ date: 1, approvedDate: 1 })
      .toArray();
    return advances.map((advance) => ({
      Date: advance.date,
      "Approval Date": advance.approvedDate ?? "",
      "Employee Code":
        employeeById.get(advance.employeeId.toHexString())?.employeeCode ??
        "Unknown",
      Employee:
        employeeById.get(advance.employeeId.toHexString())?.fullName ??
        "Unknown",
      "Amount INR": advance.amount,
      "Given By": advance.givenBy,
      Reference: advance.reference,
      Reason: advance.reason ?? advance.notes ?? "",
      Status: advance.status,
      "Payroll Claimed": advance.payrollRecordId ? "Yes" : "No",
    }));
  }
  const logs = await db
    .collection<AuditLogDocument>("auditLogs")
    .find({
      outletId: outlet._id,
      at: {
        $gte: new Date(`${from}T00:00:00.000Z`),
        $lte: new Date(`${to}T23:59:59.999Z`),
      },
    })
    .sort({ at: 1 })
    .toArray();
  return logs.map((log) => ({
    Timestamp: log.at.toISOString(),
    Actor: log.actorEmail,
    Action: log.action,
    Entity: log.entityType,
    "Entity ID": log.entityId,
    Reason: log.reason ?? "",
  }));
}

function safeCell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = formatExportDates(String(value));
  // Formula injection se bachao
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  // Numbers ko quotes me mat daalo, taaki Excel unhe number hi maane.
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  let text = formatExportDates(String(value));
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const HEADER_FILL = "FF1F7A45"; // green header
const ZEBRA_FILL = "FFF4F9F5";
const BORDER_COLOR = { argb: "FFB8C2BA" };
const thinBorder: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: BORDER_COLOR },
  left: { style: "thin", color: BORDER_COLOR },
  bottom: { style: "thin", color: BORDER_COLOR },
  right: { style: "thin", color: BORDER_COLOR },
};
const STATUS_COLORS: Record<string, { bg: string; fg: string }> = {
  Present: { bg: "FF22C55E", fg: "FF152018" },
  Absent: { bg: "FFFF4D5E", fg: "FF2C1115" },
  "Half-day": { bg: "FFFFB020", fg: "FF30220A" },
  "Half day": { bg: "FFFFB020", fg: "FF30220A" },
  "Week off": { bg: "FF8EA2C0", fg: "FF17202B" },
  ACTIVE: { bg: "FFE5F6EA", fg: "FF1E8A48" },
  COMPLETED: { bg: "FFE5F6EA", fg: "FF1E8A48" },
  APPROVED: { bg: "FFE5F6EA", fg: "FF1E8A48" },
  PAUSED: { bg: "FFFFF1D9", fg: "FFD98A0F" },
  "Not generated": { bg: "FFFFF1D9", fg: "FFD98A0F" },
  REJECTED: { bg: "FFFDE8E6", fg: "FFD6312B" },
};

/**
 * Header row 1 me hona chahiye. isEmpty=true ho to neeche "No records" note lagta hai.
 */
function styleSheet(sheet: ExcelJS.Worksheet, isEmpty = false) {
  if (isEmpty) {
    const columnCount = Math.max(sheet.getRow(1).cellCount, 1);
    const note = sheet.addRow(["No records found for this outlet and date range."]);
    if (columnCount > 1) sheet.mergeCells(note.number, 1, note.number, columnCount);
  }
  const columnCount = Math.max(sheet.getRow(1).cellCount, 1);
  const headerRow = sheet.getRow(1);

  // Column widths (merged note row ko ignore karte hain)
  for (let c = 1; c <= columnCount; c += 1) {
    let max = String(headerRow.getCell(c).value ?? "").length;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1 || (isEmpty && rowNumber === 2)) return;
      const value = row.getCell(c).value;
      const length = value === null || value === undefined ? 0 : String(value).length;
      if (length > max) max = length;
    });
    const heading = String(headerRow.getCell(c).value ?? "");
    sheet.getColumn(c).width = heading.includes("Advance Details")
      ? Math.min(72, Math.max(32, max + 4))
      : Math.min(42, Math.max(14, max + 4));
  }

  // Header
  headerRow.height = 28;
  for (let c = 1; c <= columnCount; c += 1) {
    const cell = headerRow.getCell(c);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = thinBorder;
  }

  const headings = Array.from({ length: columnCount }, (_, i) =>
    String(headerRow.getCell(i + 1).value ?? ""),
  );

  // Body
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    if (isEmpty && rowNumber === 2) {
      const cell = row.getCell(1);
      cell.font = { italic: true, color: { argb: "FF6F786F" } };
      cell.alignment = { vertical: "middle", horizontal: "left" };
      cell.border = thinBorder;
      row.height = 24;
      return;
    }
    row.height = 22;
    for (let c = 1; c <= columnCount; c += 1) {
      const cell = row.getCell(c);
      const heading = headings[c - 1];
      cell.border = thinBorder;
      if (rowNumber % 2 === 1)
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ZEBRA_FILL } };
      if (typeof cell.value === "number") {
        cell.alignment = { vertical: "middle", horizontal: "right" };
        if (heading.includes("INR")) cell.numFmt = '"₹"#,##0.00';
        else if (heading.includes("%")) cell.numFmt = "0.00";
      } else {
        cell.alignment = { vertical: "middle", horizontal: "left", wrapText: false };
        const color = typeof cell.value === "string" ? STATUS_COLORS[cell.value] : undefined;
        if (color && /status/i.test(heading)) {
          cell.font = { bold: true, color: { argb: color.fg } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color.bg } };
          cell.alignment = { vertical: "middle", horizontal: "center" };
        }
      }
    }
  });

  sheet.views = [{ state: "frozen", xSplit: 0, ySplit: 1, topLeftCell: "A2", zoomScale: 90, showGridLines: false }];
  if (!isEmpty && sheet.rowCount > 1)
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnCount } };
}

function sheetName(value: string, workbook: ExcelJS.Workbook) {
  const base =
    value
      .replace(/[\\/?*\[\]:]/g, " ")
      .trim()
      .slice(0, 31) || "Outlet";
  let name = base;
  let suffix = 2;
  while (workbook.getWorksheet(name)) {
    name = `${base.slice(0, 27)} ${suffix}`;
    suffix += 1;
  }
  return name;
}

function uniformColumnName(item: UniformReportItem) {
  return `${item.label} Uniform Deduction INR`;
}

function sumExportRows(rows: ExportRow[]): ExportRow {
  const totals: ExportRow = { Employee: "TOTAL" };
  for (const row of rows)
    for (const [header, value] of Object.entries(row))
      if (typeof value === "number")
        totals[header] = Number(totals[header] ?? 0) + value;
  return totals;
}

function emptyHeaders(
  type: string,
  canReadSalary = false,
  uniformItems: UniformReportItem[] = [],
): string[] {
  if (type === "loans")
    return [
      "Employee Code",
      "Employee",
      "Outlet",
      "Payroll Month",
      "Original Loan INR",
      "Remaining Balance INR",
      "Total Repaid INR",
      "Scheduled Deduction INR",
      "Actual Deduction INR",
      "Installment Status",
      "Expected Completion Month",
      "Status",
      "Notes",
    ];
  if (type === "away")
    return ["Employee", "Employee Code", "Outlet", "Date", "Status"];
  if (type === "attendance") {
    return getAttendanceExportColumns(canReadSalary, uniformItems);
  }
  if (type === "salary")
    return [
      "Month",
      "Outlet Code",
      "Employee Code",
      "Employee",
      "Designation",
      "Period",
      "Days P / A / HD / WO",
      "Days filled",
      "Monthly base salary INR",
      "Gross INR",
      "Advance Details (Date / Amount INR)",
      "Total Advances INR",
      "Employee ESI INR",
      "Employee PF (deduction) INR",
      "Employer PF (tracked) INR",
      "Loan deduction INR",
      "Net payable INR",
      "Status",
    ];
  if (type === "employees")
    return [
      "Code",
      "Name",
      "Designation",
      "Employment Type",
      "Mobile",
      "Date Joined",
      "Base Salary INR",
      "Salary Method",
      "PF Enabled",
      "Employee PF %",
      "Employer PF %",
      "ESI Enabled",
      "Employee ESI %",
      "Active",
    ];
  if (type === "advances")
    return [
      "Date",
      "Approval Date",
      "Employee Code",
      "Employee",
      "Amount INR",
      "Given By",
      "Reference",
      "Advance Details (Date / Amount INR)",
      "Reason",
      "Total Advances INR",
      "Status",
      "Payroll Claimed",
    ];
  return ["Timestamp", "Actor", "Action", "Entity", "Entity ID", "Reason"];
}