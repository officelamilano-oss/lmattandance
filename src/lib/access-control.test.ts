import assert from "node:assert/strict";
import test from "node:test";
import { designationPermissionGroups } from "./access-control";

test("designation permission controls contain one switch per permission", () => {
  const permissions = designationPermissionGroups.flatMap((group) =>
    group.permissions.map((permission) => permission.value),
  );
  assert.equal(new Set(permissions).size, permissions.length);
});
