import ExcelJS from "exceljs";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, assertSameOrigin } from "@/lib/http";
import { getDb } from "@/lib/mongodb";
import { getActor } from "@/lib/permissions";
import type { OutletDocument, VoucherDocument, VoucherRowDocument } from "@/lib/models";
import { dateOnlySchema } from "@/lib/validation/common";
import { consumeVoucherRateLimit } from "@/lib/voucher-rate-limit";

type ImportVoucher = {
  outletId: ObjectId;
  outletCode: string;
  voucherNo: string;
  voucherDate: string;
  receivedFrom: string;
  onAccountOf: string;
  name: string;
  wordsManual: string;
  receivedBy: string;
  approvedByLabel: string;
  rows: VoucherRowDocument[];
  totalPaise: number;
};

function normalizedHeader(value: unknown) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return { date: "voucher_date", details: "details_text" }[normalized] ?? normalized;
}

function cellValue(value: unknown): unknown {
  if (
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string"
  )
    return value.text;
  if (
    typeof value === "object" &&
    value !== null &&
    "result" in value
  )
    return value.result;
  return value;
}

function cellText(value: unknown) {
  const raw = cellValue(value);
  return typeof raw === "string" || typeof raw === "number"
    ? String(raw).trim()
    : "";
}

function parseDate(value: unknown): string | null {
  const raw = cellValue(value);
  if (raw instanceof Date && !Number.isNaN(raw.valueOf()))
    return raw.toISOString().slice(0, 10);
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000);
    return date.toISOString().slice(0, 10);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (dateOnlySchema.safeParse(trimmed).success) return trimmed;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const date = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return dateOnlySchema.safeParse(date).success ? date : null;
}

function parseAmount(value: unknown) {
  const raw = cellValue(value);
  const amount =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : typeof raw === "string"
        ? Number(raw.trim().replaceAll(",", ""))
        : NaN;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000)
    return null;
  const paise = Math.round(amount * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

function worksheetRows(
  sheet: ExcelJS.Worksheet | undefined,
  requiredHeaders: string[],
) {
  if (!sheet) throw new Error("VOUCHER_IMPORT_SHEETS_REQUIRED");
  const positions = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    positions.set(normalizedHeader(cell.value), column);
  });
  const missing = requiredHeaders.filter((header) => !positions.has(header));
  if (missing.length) throw new Error(`VOUCHER_IMPORT_HEADERS:${missing.join(",")}`);
  const rows: Array<Record<string, unknown>> = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    let hasValue = false;
    row.eachCell((cell) => {
      if (cellText(cell.value)) hasValue = true;
    });
    if (!hasValue) continue;
    rows.push(
      Object.fromEntries(
        [...positions].map(([header, column]) => [
          header,
          cellValue(row.getCell(column).value),
        ]),
      ),
    );
  }
  return rows;
}

async function validateWorkbook(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as never);
  const voucherRows = worksheetRows(workbook.getWorksheet("Vouchers"), [
    "outlet_code",
    "voucher_no",
    "voucher_date",
    "received_from",
    "on_account_of",
    "name",
    "sum_in_words_manual",
    "received_by",
    "approved_by_label",
  ]);
  const detailRows = worksheetRows(workbook.getWorksheet("Details"), [
    "voucher_no",
    "outlet_code",
    "details_text",
    "amount",
  ]);
  if (voucherRows.length > 2000 || detailRows.length > 16_000)
    throw new Error("VOUCHER_IMPORT_ROW_LIMIT");
  const db = await getDb();
  const outlets = await db
    .collection<OutletDocument>("outlets")
    .find({ active: true })
    .toArray();
  const outletByCode = new Map(
    outlets.map((outlet) => [outlet.code.toUpperCase(), outlet]),
  );
  const issues = voucherRows.map(() => [] as string[]);
  const voucherIdentity = (row: Record<string, unknown>) =>
    `${cellText(row.outlet_code).toUpperCase()}\u0000${cellText(row.voucher_no).toUpperCase()}`;
  const detailMap = new Map<string, Array<{ details: string; amountPaise: number }>>();
  const detailErrors = new Map<string, string[]>();
  for (const [index, detail] of detailRows.entries()) {
    const key = voucherIdentity(detail);
    const details = cellText(detail.details_text);
    const amountPaise = parseAmount(detail.amount);
    const errors: string[] = [];
    if (!details) errors.push(`Details row ${index + 2}: details text is required.`);
    if (amountPaise === null) errors.push(`Details row ${index + 2}: amount is invalid.`);
    if (errors.length) {
      detailErrors.set(key, [...(detailErrors.get(key) ?? []), ...errors]);
      continue;
    }
    const rows = detailMap.get(key) ?? [];
    rows.push({ details, amountPaise: amountPaise! });
    detailMap.set(key, rows);
  }
  const seen = new Set<string>();
  const workbookVoucherKeys = new Set(voucherRows.map(voucherIdentity));
  const records: Array<{
    voucher: ImportVoucher | null;
    errors: string[];
    row: number;
    sheet: "Vouchers" | "Details";
  }> = [];
  for (const [index, row] of voucherRows.entries()) {
    const errors = issues[index];
    const outletCode = cellText(row.outlet_code).toUpperCase();
    const voucherNo = cellText(row.voucher_no);
    const key = voucherIdentity(row);
    const outlet = outletByCode.get(outletCode);
    const voucherDate = parseDate(row.voucher_date);
    if (!outlet) errors.push("Outlet code does not exist or is inactive.");
    if (!voucherNo) errors.push("Voucher No is required.");
    if (!voucherDate) errors.push("Date must be dd/mm/yyyy or yyyy-mm-dd.");
    if (seen.has(key)) errors.push("Voucher No is duplicated in this file.");
    seen.add(key);
    const details = detailMap.get(key) ?? [];
    errors.push(...(detailErrors.get(key) ?? []));
    if (details.length > 8) errors.push("A voucher can have at most 8 details rows.");
    if (!details.length) errors.push("At least one details row is required.");
    const totalPaise = details.reduce((sum, item) => sum + item.amountPaise, 0);
    if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0 || totalPaise > 10_000_000_000)
      errors.push("Voucher total must be greater than zero and within the limit.");
    const voucher: ImportVoucher | null =
      outlet && voucherNo && voucherDate
        ? {
            outletId: outlet._id,
            outletCode,
            voucherNo,
            voucherDate,
            receivedFrom: cellText(row.received_from),
            onAccountOf: cellText(row.on_account_of),
            name: cellText(row.name),
            wordsManual: cellText(row.sum_in_words_manual),
            receivedBy: cellText(row.received_by),
            approvedByLabel: cellText(row.approved_by_label),
            rows: details.map((detail, rowIndex) => ({
              id: `import-${index + 1}-${rowIndex + 1}`,
              lineNo: rowIndex + 1,
              details: detail.details,
              amountPaise: detail.amountPaise,
            })),
            totalPaise,
          }
        : null;
    records.push({ voucher, errors, row: index + 2, sheet: "Vouchers" });
  }
  for (const [index, detail] of detailRows.entries()) {
    if (workbookVoucherKeys.has(voucherIdentity(detail))) continue;
    records.push({
      voucher: null,
      errors: [`Details row ${index + 2} does not match a voucher row.`],
      row: index + 2,
      sheet: "Details",
    });
  }
  const duplicateFilters = records
    .filter(({ voucher, errors }) => voucher && errors.length === 0)
    .map(({ voucher }) => ({
      outletId: voucher!.outletId,
      voucherNoNormalized: voucher!.voucherNo.toLocaleUpperCase("en-IN"),
    }));
  if (duplicateFilters.length) {
    const existing = await db
      .collection<VoucherDocument>("vouchers")
      .find({ $or: duplicateFilters })
      .project({ outletId: 1, voucherNoNormalized: 1 })
      .toArray();
    const duplicates = new Set(
      existing.map(
        (voucher) =>
          `${voucher.outletId.toHexString()}\u0000${voucher.voucherNoNormalized}`,
      ),
    );
    for (const record of records) {
      if (!record.voucher) continue;
      const key = `${record.voucher.outletId.toHexString()}\u0000${record.voucher.voucherNo.toLocaleUpperCase("en-IN")}`;
      if (duplicates.has(key)) record.errors.push("Voucher No already exists for this outlet.");
    }
  }
  return records;
}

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
    const formData = await request.formData();
    const mode = z.enum(["preview", "commit"]).parse(formData.get("mode"));
    const file = formData.get("file");
    if (!(file instanceof File))
      return NextResponse.json({ error: "Select an Excel file." }, { status: 400 });
    if (
      file.size <= 0 ||
      file.size > 2 * 1024 * 1024 ||
      !file.name.toLowerCase().endsWith(".xlsx")
    )
      return NextResponse.json(
        { error: "Upload an .xlsx file under 2 MB." },
        { status: 400 },
      );
    const records = await validateWorkbook(new Uint8Array(await file.arrayBuffer()));
    if (mode === "preview")
      return NextResponse.json({
        validCount: records.filter((record) => !record.errors.length).length,
        invalidCount: records.filter((record) => record.errors.length).length,
        rows: records.map(({ voucher, errors, row, sheet }) => ({
          row,
          sheet,
          outletCode: voucher?.outletCode ?? "",
          voucherNo: voucher?.voucherNo ?? "",
          voucherDate: voucher?.voucherDate ?? "",
          totalPaise: voucher?.totalPaise ?? 0,
          errors,
        })),
      });

    const importAsApproved = formData.get("importAsApproved") === "true";
    const importValidOnly = formData.get("importValidOnly") === "true";
    if (!importValidOnly && records.some((record) => record.errors.length))
      return NextResponse.json(
        { error: "Fix invalid rows or choose Import valid rows only." },
        { status: 400 },
      );
    const validRecords = records.filter(
      (record): record is typeof record & { voucher: ImportVoucher } =>
        Boolean(record.voucher) && record.errors.length === 0,
    );
    const now = new Date();
    const documents: VoucherDocument[] = validRecords.map(({ voucher }) => ({
      _id: new ObjectId(),
      outletId: voucher.outletId,
      createdById: actor.id,
      updatedById: actor.id,
      voucherNo: voucher.voucherNo,
      voucherNoNormalized: voucher.voucherNo.toLocaleUpperCase("en-IN"),
      voucherDate: voucher.voucherDate,
      receivedFrom: voucher.receivedFrom,
      onAccountOf: voucher.onAccountOf,
      name: voucher.name,
      wordsAuto: !voucher.wordsManual,
      wordsManual: voucher.wordsManual || null,
      rows: voucher.rows,
      totalPaise: voucher.totalPaise,
      receivedBy: voucher.receivedBy,
      approvedByLabel: voucher.approvedByLabel,
      showSignature: true,
      status: importAsApproved ? "APPROVED" : "SUBMITTED",
      submittedAt: now,
      submittedById: actor.id,
      ...(importAsApproved ? { approvedAt: now, approvedById: actor.id } : {}),
      source: "EXCEL_IMPORT",
      createdAt: now,
      updatedAt: now,
    }));
    if (documents.length)
      await (await getDb()).collection<VoucherDocument>("vouchers").insertMany(documents);
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_IMPORTED",
      entityType: "voucher_import",
      entityId: new ObjectId().toHexString(),
      entityLabel: `${documents.length} voucher(s)`,
      changes: {
        rowCount: { before: 0, after: documents.length },
        importAsApproved: { before: false, after: importAsApproved },
      },
    });
    return NextResponse.json({
      createdCount: documents.length,
      failedCount: records.length - documents.length,
      createdVoucherIds: documents.map((voucher) => voucher._id.toHexString()),
      failures: records
        .filter((record) => record.errors.length)
        .map((record) => ({
          row: record.row,
          sheet: record.sheet,
          errors: record.errors,
        })),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "VOUCHER_IMPORT_SHEETS_REQUIRED")
      return NextResponse.json(
        { error: 'Workbook must contain "Vouchers" and "Details" sheets.' },
        { status: 400 },
      );
    if (error instanceof Error && error.message.startsWith("VOUCHER_IMPORT_HEADERS:"))
      return NextResponse.json(
        { error: `Missing required headers: ${error.message.split(":")[1]}` },
        { status: 400 },
      );
    if (error instanceof Error && error.message === "VOUCHER_IMPORT_ROW_LIMIT")
      return NextResponse.json(
        { error: "The workbook exceeds the 2,000 voucher / 16,000 detail row limit." },
        { status: 400 },
      );
    return apiError(error);
  }
}
