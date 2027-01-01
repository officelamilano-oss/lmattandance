import "../../../globals.css";
import { VoucherEditorPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default async function EditVoucherPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireActor("voucher.create");
  const { id } = await params;
  return <VoucherEditorPage today={getTodayInIndia()} voucherId={id} />;
}
