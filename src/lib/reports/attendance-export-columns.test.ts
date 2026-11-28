import assert from "node:assert/strict";
import test from "node:test";
import {
  ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS,
  getAttendanceExportColumns,
  getVisibleAttendanceExportHeaders,
} from "./attendance-export-columns";

test("attendance export columns default to the requested unchecked fields", () => {
  const columns = getAttendanceExportColumns(true, []);
  const rows = [
    Object.fromEntries(columns.map((column) => [column, 1])),
  ];
  const headers = getVisibleAttendanceExportHeaders(
    rows,
    columns,
    new Set(ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS),
  );

  assert.ok(headers.includes("Present"));
  for (const column of ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS)
    assert.ok(!headers.includes(column), `${column} should be unchecked`);
  assert.equal(
    columns.filter(
      (column) => column === "Attendance Salary Before Deductions INR",
    ).length,
    1,
  );
});

test("loan and uniform columns appear only when at least one employee has an amount", () => {
  const columns = getAttendanceExportColumns(true, [
    { key: "shirt", label: "Shirt" },
    { key: "shoes", label: "Shoes" },
  ]);
  const rows = [
    {
      Employee: "A",
      "Loan Deduction INR": 0,
      "Shirt Uniform Deduction INR": 25,
      "Shoes Uniform Deduction INR": 0,
      "Total Uniform Deduction INR": 25,
      "Remaining Uniform Balance INR": 0,
    },
    {
      Employee: "B",
      "Loan Deduction INR": 100,
      "Shirt Uniform Deduction INR": 0,
      "Shoes Uniform Deduction INR": 0,
      "Total Uniform Deduction INR": 25,
      "Remaining Uniform Balance INR": 0,
    },
  ];

  const headers = getVisibleAttendanceExportHeaders(rows, columns, new Set());

  assert.ok(headers.includes("Loan Deduction INR"));
  assert.ok(headers.includes("Shirt Uniform Deduction INR"));
  assert.ok(!headers.includes("Shoes Uniform Deduction INR"));
  assert.ok(headers.includes("Total Uniform Deduction INR"));
  assert.ok(!headers.includes("Remaining Uniform Balance INR"));
});

test("loan and uniform columns are omitted when all exported amounts are zero", () => {
  const columns = getAttendanceExportColumns(true, [
    { key: "shirt", label: "Shirt" },
  ]);
  const headers = getVisibleAttendanceExportHeaders(
    [
      {
        Employee: "A",
        "Loan Deduction INR": 0,
        "Shirt Uniform Deduction INR": 0,
        "Total Uniform Deduction INR": 0,
        "Remaining Uniform Balance INR": 0,
      },
    ],
    columns,
    new Set(),
  );

  assert.ok(!headers.includes("Loan Deduction INR"));
  assert.ok(!headers.includes("Shirt Uniform Deduction INR"));
  assert.ok(!headers.includes("Total Uniform Deduction INR"));
  assert.ok(!headers.includes("Remaining Uniform Balance INR"));
});
