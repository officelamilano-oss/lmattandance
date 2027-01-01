import { Suspense } from "react";
import "../../../globals.css";
import {
  VoucherListPage,
  VoucherPageLoading,
} from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default function AdminVouchersPage() {
  return (
    <Suspense fallback={<VoucherPageLoading kind="approvals" />}>
      <AdminVouchersContent />
    </Suspense>
  );
}

async function AdminVouchersContent() {
  const actor = await requireActor("voucher.approve");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  return <VoucherListPage admin />;
}
