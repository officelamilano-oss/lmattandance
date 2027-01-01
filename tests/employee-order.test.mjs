import test from "node:test";
import assert from "node:assert/strict";
import { compareEmployeeSequence } from "../src/lib/employee-order.ts";

test("employee sequence uses numeric order within employee-code prefixes", () => {
  const employees = ["SUR0006", "SUR0004", "SUR0010", "SUR0001"].map(
    (employeeCode) => ({
      employeeCode,
      employeeCodeNormalized: employeeCode,
    }),
  );

  employees.sort(compareEmployeeSequence);

  assert.deepEqual(
    employees.map((employee) => employee.employeeCode),
    ["SUR0001", "SUR0004", "SUR0006", "SUR0010"],
  );
});
