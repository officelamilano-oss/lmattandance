import "../../../../globals.css";
import { VoucherImportPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default async function VoucherImportRoute() {
  const actor = await requireActor("voucher.import");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  return <VoucherImportPage />;
}
