import "../../../globals.css";
import { VoucherListPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default async function AdminVouchersPage() {
  const actor = await requireActor("voucher.approve");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  return <VoucherListPage admin />;
}
