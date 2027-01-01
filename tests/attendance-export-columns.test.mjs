import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS,
  getAttendanceExportColumns,
  getVisibleAttendanceExportHeaders,
} from "../src/lib/reports/attendance-export-columns.ts";

test("attendance exports include Not Marked and its dates by default", () => {
  const visibleHeaders = getVisibleAttendanceExportHeaders(
    [],
    getAttendanceExportColumns(false, []),
    new Set(ATTENDANCE_EXPORT_DEFAULT_HIDDEN_COLUMNS),
  );

  assert.ok(visibleHeaders.includes("Not Marked"));
  assert.ok(visibleHeaders.includes("Not Marked Dates"));
});
