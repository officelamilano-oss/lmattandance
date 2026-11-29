import "../../globals.css";
import { Suspense } from "react";
import { AddVoucherPage } from "@/components/add-voucher-page";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default function AddVoucherRoute() {
  return (
    <Suspense
      fallback={<div className="content-area">Loading voucher...</div>}
    >
      <AuthorizedAddVoucherRoute />
    </Suspense>
  );
}

async function AuthorizedAddVoucherRoute() {
  const actor = await requireActor("reports.export");
  return <AddVoucherPage preparedBy={actor.name} today={getTodayInIndia()} />;
}