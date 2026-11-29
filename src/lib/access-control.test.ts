import assert from "node:assert/strict";
import test from "node:test";
import { designationPermissionGroups } from "./access-control";

test("designation permission controls contain one switch per permission", () => {
  const permissions = designationPermissionGroups.flatMap((group) =>
    group.permissions.map((permission) => permission.value),
  );
  assert.equal(new Set(permissions).size, permissions.length);
});

test("face attendance reports have their own permission", () => {
  const faceReports = designationPermissionGroups
    .flatMap((group) => group.permissions)
    .find((permission) => permission.value === "face.reports.read");
  assert.equal(faceReports?.label, "View Face Attendance Reports");
  assert.notEqual(faceReports?.value, "employees.read");
});
