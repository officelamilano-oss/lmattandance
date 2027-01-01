import "../../../globals.css";
import { VoucherEditorPage } from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";
import { redirect } from "next/navigation";

export default async function EditVoucherPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireActor("voucher.create");
  if (!actor.permissions.includes("voucher.read")) redirect("/unauthorized");
  const { id } = await params;
  return <VoucherEditorPage today={getTodayInIndia()} voucherId={id} />;
}
