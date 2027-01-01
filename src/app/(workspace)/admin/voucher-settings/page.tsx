import "../../../globals.css";
import { VoucherSignatureSettingsPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default async function VoucherSettingsRoute() {
  const actor = await requireActor("voucher.settings");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  return <VoucherSignatureSettingsPage />;
}
