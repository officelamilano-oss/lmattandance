import "../../../../../globals.css";
import { VoucherEditorPage } from "@/components/voucher-pages";
import { getTodayInIndia } from "@/lib/voucher-format";
import { requireActor } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default async function AdminVoucherEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireActor("voucher.create");
  if (actor.role !== "MAIN_ADMIN") redirect("/unauthorized");
  const { id } = await params;
  return <VoucherEditorPage admin today={getTodayInIndia()} voucherId={id} />;
}
