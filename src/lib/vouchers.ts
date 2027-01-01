import { ObjectId } from "mongodb";
import type {
  Permission,
  UserRole,
  VoucherDocument,
  VoucherStatus,
} from "@/lib/models";
import type { Actor } from "@/lib/permissions";

export function getVoucherOutletId(actor: Actor, requestedOutletId?: string) {
  if (actor.role === "MAIN_ADMIN") {
    if (!requestedOutletId || !ObjectId.isValid(requestedOutletId))
      throw new Error("VOUCHER_OUTLET_REQUIRED");
    return new ObjectId(requestedOutletId);
  }
  if (actor.role === "OUTLET_USER") {
    if (actor.outletIds.length !== 1)
      throw new Error("VOUCHER_SINGLE_OUTLET_REQUIRED");
    const outletId = actor.outletIds[0];
    if (
      requestedOutletId &&
      (!ObjectId.isValid(requestedOutletId) ||
        !new ObjectId(requestedOutletId).equals(outletId))
    )
      throw new Error("OUTLET_FORBIDDEN");
    return outletId;
  }
  throw new Error("VOUCHER_FORBIDDEN");
}

export function canViewVoucher(
  role: UserRole,
  outletIds: readonly ObjectId[],
  voucher: Pick<VoucherDocument, "outletId">,
) {
  return (
    role === "MAIN_ADMIN" ||
    (role === "OUTLET_USER" &&
      outletIds.some((outletId) => outletId.equals(voucher.outletId)))
  );
}

export function canEditVoucher(
  role: UserRole,
  outletIds: readonly ObjectId[],
  voucher: Pick<VoucherDocument, "outletId" | "status">,
) {
  if (!canViewVoucher(role, outletIds, voucher)) return false;
  if (role === "MAIN_ADMIN")
    return voucher.status === "DRAFT" || voucher.status === "SUBMITTED";
  return voucher.status === "DRAFT" || voucher.status === "REJECTED";
}

export function canDeleteVoucher(
  role: UserRole,
  outletIds: readonly ObjectId[],
  voucher: Pick<VoucherDocument, "outletId" | "status">,
) {
  return (
    role === "OUTLET_USER" &&
    canViewVoucher(role, outletIds, voucher) &&
    (voucher.status === "DRAFT" || voucher.status === "REJECTED")
  );
}

export function canTransitionVoucher(
  role: UserRole,
  from: VoucherStatus,
  action: "SUBMIT" | "APPROVE" | "REJECT",
) {
  if (action === "SUBMIT")
    return role === "OUTLET_USER" && (from === "DRAFT" || from === "REJECTED");
  if (action === "APPROVE" || action === "REJECT")
    return role === "MAIN_ADMIN" && from === "SUBMITTED";
  return false;
}

export function canSubmitVoucher(
  role: UserRole,
  permissions: readonly Permission[],
  outletCount: number,
) {
  return (
    role === "OUTLET_USER" &&
    permissions.includes("voucher.create") &&
    outletCount === 1
  );
}

export function totalVoucherPaise(
  rows: ReadonlyArray<{ amountPaise: number }>,
) {
  const total = rows.reduce((sum, row) => sum + row.amountPaise, 0);
  if (!Number.isSafeInteger(total) || total < 0)
    throw new RangeError("Voucher total must be a non-negative safe integer.");
  return total;
}

export function getNextVoucherSequenceNumber(
  currentCounter: number | undefined,
  highestExisting: number,
) {
  const nextNumber = Math.max(currentCounter ?? 0, highestExisting) + 1;
  if (!Number.isSafeInteger(nextNumber))
    throw new RangeError("Voucher sequence exceeds the safe integer limit.");
  return nextNumber;
}
