import "../../../globals.css";
import { VoucherEditorPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default async function NewVoucherPage() {
  await requireActor("voucher.create");
  return <VoucherEditorPage today={getTodayInIndia()} />;
}
