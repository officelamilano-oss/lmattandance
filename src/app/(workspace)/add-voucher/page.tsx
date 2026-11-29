import "../../globals.css";
import { AddVoucherPage } from "@/components/add-voucher-page";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default async function AddVoucherRoute() {
  const actor = await requireActor("reports.export");
  return <AddVoucherPage preparedBy={actor.name} today={getTodayInIndia()} />;
}