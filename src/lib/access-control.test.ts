import assert from "node:assert/strict";
import test from "node:test";
import {
  allPermissionValues,
  canViewNotes,
  designationPermissionGroups,
  isPermissionToggleOn,
  legacyOutletDefaultPermissions,
  setPermissionToggle,
} from "./access-control";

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

test("Notes remain visible unless the hide permission is enabled", () => {
  assert.equal(canViewNotes("OUTLET_USER", []), true);
  assert.equal(canViewNotes("CO_ADMIN", ["notes.hide"]), false);
  assert.equal(canViewNotes("MAIN_ADMIN", ["notes.hide"]), true);
});

test("Notes toggle on shows the page and off hides it", () => {
  assert.equal(isPermissionToggleOn("notes.hide", []), true);
  assert.equal(isPermissionToggleOn("notes.hide", ["notes.hide"]), false);
  assert.deepEqual(setPermissionToggle("notes.hide", [], false), ["notes.hide"]);
  assert.deepEqual(
    setPermissionToggle("notes.hide", ["notes.hide"], true),
    [],
  );
});

test("voucher creation permission includes submission in the designation editor", () => {
  const voucherPermissions = designationPermissionGroups.find(
    (group) => group.title === "Vouchers",
  )?.permissions;
  assert.deepEqual(
    voucherPermissions?.map(({ value }) => value),
    ["voucher.read", "voucher.create"],
  );
  assert.match(
    voucherPermissions?.find(({ value }) => value === "voucher.create")?.label ??
      "",
    /submit for approval/i,
  );
  assert.ok(allPermissionValues.includes("voucher.submit"));
});

test("outlet-user defaults show voucher creation without the voucher list", () => {
  assert.ok(legacyOutletDefaultPermissions.includes("voucher.create"));
  assert.ok(legacyOutletDefaultPermissions.includes("voucher.submit"));
  assert.ok(!legacyOutletDefaultPermissions.includes("voucher.read"));
});
