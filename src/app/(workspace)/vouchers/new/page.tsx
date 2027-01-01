import "../../../globals.css";
import { VoucherEditorPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default async function NewVoucherPage() {
  const actor = await requireActor("voucher.create");
  return (
    <VoucherEditorPage
      today={getTodayInIndia()}
      admin={actor.role === "MAIN_ADMIN"}
      canReadVouchers={actor.permissions.includes("voucher.read")}
    />
  );
}
