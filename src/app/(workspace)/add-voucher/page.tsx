import { redirect } from "next/navigation";
import { requireActor } from "@/lib/permissions";

export default async function AddVoucherRoute() {
  await requireActor("voucher.create");
  redirect("/vouchers/new");
}