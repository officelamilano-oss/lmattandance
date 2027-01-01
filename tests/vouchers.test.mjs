import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import {
  canDeleteVoucher,
  canEditVoucher,
  canSubmitVoucher,
  canTransitionVoucher,
  canViewVoucher,
  getNextVoucherSequenceNumber,
  getVoucherOutletId,
  totalVoucherPaise,
} from "../src/lib/vouchers.ts";
import { voucherInputSchema } from "../src/lib/validation/business.ts";

const firstOutlet = new ObjectId("000000000000000000000001");
const otherOutlet = new ObjectId("000000000000000000000002");

function actor(role, outletIds = []) {
  return {
    id: new ObjectId(),
    email: "actor@example.test",
    name: "Actor",
    role,
    outletIds,
    permissions: [],
  };
}

function voucher(outletId, status) {
  return { outletId, status };
}

test("outlet users are restricted to one assigned outlet", () => {
  assert.equal(
    getVoucherOutletId(actor("OUTLET_USER", [firstOutlet])).toHexString(),
    firstOutlet.toHexString(),
  );
  assert.throws(
    () => getVoucherOutletId(actor("OUTLET_USER", [firstOutlet, otherOutlet])),
    /VOUCHER_SINGLE_OUTLET_REQUIRED/,
  );
  assert.throws(
    () =>
      getVoucherOutletId(actor("OUTLET_USER", [firstOutlet]), otherOutlet.toHexString()),
    /OUTLET_FORBIDDEN/,
  );
});

test("outlet users can only view and edit their own editable vouchers", () => {
  const outletActor = actor("OUTLET_USER", [firstOutlet]);
  assert.equal(canViewVoucher("OUTLET_USER", outletActor.outletIds, voucher(firstOutlet, "DRAFT")), true);
  assert.equal(canViewVoucher("OUTLET_USER", outletActor.outletIds, voucher(otherOutlet, "DRAFT")), false);
  assert.equal(canEditVoucher("OUTLET_USER", outletActor.outletIds, voucher(firstOutlet, "REJECTED")), true);
  assert.equal(canEditVoucher("OUTLET_USER", outletActor.outletIds, voucher(firstOutlet, "SUBMITTED")), false);
  assert.equal(canDeleteVoucher("OUTLET_USER", outletActor.outletIds, voucher(firstOutlet, "DRAFT")), true);
  assert.equal(canDeleteVoucher("OUTLET_USER", outletActor.outletIds, voucher(firstOutlet, "APPROVED")), false);
});

test("voucher status transitions enforce outlet and admin workflows", () => {
  assert.equal(canTransitionVoucher("OUTLET_USER", "DRAFT", "SUBMIT"), true);
  assert.equal(canTransitionVoucher("OUTLET_USER", "REJECTED", "SUBMIT"), true);
  assert.equal(canTransitionVoucher("OUTLET_USER", "SUBMITTED", "SUBMIT"), false);
  assert.equal(canTransitionVoucher("MAIN_ADMIN", "SUBMITTED", "APPROVE"), true);
  assert.equal(canTransitionVoucher("MAIN_ADMIN", "SUBMITTED", "REJECT"), true);
  assert.equal(canTransitionVoucher("MAIN_ADMIN", "APPROVED", "REJECT"), false);
});

test("voucher creation permission also allows outlet users to submit", () => {
  assert.equal(
    canSubmitVoucher("OUTLET_USER", ["voucher.create"], 1),
    true,
  );
  assert.equal(canSubmitVoucher("OUTLET_USER", ["voucher.submit"], 1), false);
  assert.equal(
    canSubmitVoucher("OUTLET_USER", ["voucher.create"], 2),
    false,
  );
});

test("voucher input validates amounts, detail text, and maximum rows", () => {
  const valid = {
    voucherNo: "V-1",
    voucherDate: "2026-12-30",
    rows: [
      { id: "row-1", lineNo: 1, details: "Ingredients", amountPaise: 10050 },
    ],
  };
  assert.equal(voucherInputSchema.safeParse(valid).success, true);
  assert.equal(
    voucherInputSchema.safeParse({
      ...valid,
      rows: [{ ...valid.rows[0], details: "" }],
    }).success,
    false,
  );
  assert.equal(
    voucherInputSchema.safeParse({
      ...valid,
      rows: Array.from({ length: 9 }, (_, index) => ({
        ...valid.rows[0],
        id: `row-${index}`,
        lineNo: index + 1,
      })),
    }).success,
    false,
  );
});

test("voucher totals use exact integer paise", () => {
  assert.equal(totalVoucherPaise([{ amountPaise: 101 }, { amountPaise: 99 }]), 200);
  assert.throws(() => totalVoucherPaise([{ amountPaise: Number.MAX_SAFE_INTEGER }, { amountPaise: 1 }]), RangeError);
});

test("voucher sequence starts at one and continues after existing or reserved numbers", () => {
  assert.equal(getNextVoucherSequenceNumber(undefined, 0), 1);
  assert.equal(getNextVoucherSequenceNumber(undefined, 4), 5);
  assert.equal(getNextVoucherSequenceNumber(8, 6), 9);
  assert.throws(
    () => getNextVoucherSequenceNumber(Number.MAX_SAFE_INTEGER, 0),
    RangeError,
  );
});
