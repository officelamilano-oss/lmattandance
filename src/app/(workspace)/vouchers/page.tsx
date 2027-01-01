import "../../globals.css";
import { VoucherListPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";

export default async function VouchersPage() {
  const actor = await requireActor("voucher.read");
  return (
    <VoucherListPage
      canCreate={actor.permissions.includes("voucher.create")}
      canSeeSignature={actor.role === "MAIN_ADMIN"}
    />
  );
}
