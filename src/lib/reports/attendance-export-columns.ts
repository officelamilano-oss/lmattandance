export const ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS = [
  "Not Marked",
  "Allowed Week Off",
  "Total Equivalent Days",
  "Chargeable Days",
  "Attendance Deduction INR",
  "Not Marked Deduction INR",
  "Used / Allowed (Days)",
  "Present Dates",
  "Absent Dates",
  "Half Day Dates",
  "Week Off Dates",
  "Missing Dates",
  "Unsubmitted Dates",
  "Attendance Salary Before Deductions INR",
  "Total Advances INR",
  "Other Deductions INR",
] as const;

const BASE_ATTENDANCE_COLUMNS = [
  "Outlet",
  "Employee Code",
  "Employee",
  "Designation",
  "Present",
  "Absent",
  "Half Days",
  "Week Offs",
  "Attendance Filled Days",
  "Not Marked",
  "Allowed Week Off",
  "Total Equivalent Days",
  "Chargeable Days",
  "Attendance Deduction INR",
  "Not Marked Deduction INR",
  "Used / Allowed (Days)",
  "Present Dates",
  "Absent Dates",
  "Half Day Dates",
  "Week Off Dates",
  "Missing Dates",
  "Unsubmitted Dates",
];

const SALARY_ATTENDANCE_COLUMNS = [
  "Fixed Monthly Salary INR",
  "Salary per Paid Day INR",
  "Paid Attendance Days",
  "Attendance Salary Before Deductions INR",
  "Advance Details (Date / Amount INR)",
  "Total Advances INR",
  "Advance Deduction INR",
  "Employee ESI INR",
  "Employee PF INR",
  "Employer PF INR",
  "Loan Deduction INR",
  "Other Deductions INR",
];

export function getAttendanceExportColumns(
  canReadSalary: boolean,
  uniformItems: readonly { key: string; label: string }[],
) {
  const columns = [...BASE_ATTENDANCE_COLUMNS];
  if (!canReadSalary) return columns;

  columns.push(
    ...SALARY_ATTENDANCE_COLUMNS,
    ...uniformItems.map((item) => `${item.label} Uniform Deduction INR`),
    "Total Uniform Deduction INR",
    "Remaining Uniform Balance INR",
    "Net Payable INR",
  );
  return columns;
}

export function getVisibleAttendanceExportHeaders(
  rows: readonly Record<string, unknown>[],
  fallbackHeaders: readonly string[],
  excludedColumns: ReadonlySet<string>,
) {
  const headers = rows.length
    ? [...new Set(rows.flatMap((row) => Object.keys(row)))]
    : fallbackHeaders;

  return headers.filter((header) => {
    if (excludedColumns.has(header)) return false;
    const amountBasedColumn =
      header === "Loan Deduction INR" ||
      header.endsWith(" Uniform Deduction INR") ||
      header === "Remaining Uniform Balance INR";
    if (!amountBasedColumn) return true;
    return rows.some((row) => {
      const value = row[header];
      return typeof value === "number" && Number.isFinite(value) && value !== 0;
    });
  });
}
