import "../../globals.css";
import { VoucherListPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";

export default async function VouchersPage() {
  await requireActor("voucher.read");
  return <VoucherListPage />;
}
