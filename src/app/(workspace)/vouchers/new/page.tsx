import { Suspense } from "react";
import "../../../globals.css";
import {
  VoucherEditorPage,
  VoucherPageLoading,
} from "@/components/voucher-pages";
import { requireActor } from "@/lib/permissions";
import { getTodayInIndia } from "@/lib/voucher-format";

export default function NewVoucherPage() {
  return (
    <Suspense fallback={<VoucherPageLoading kind="editor" />}>
      <NewVoucherContent />
    </Suspense>
  );
}

async function NewVoucherContent() {
  const actor = await requireActor("voucher.create");
  return (
    <VoucherEditorPage
      today={getTodayInIndia()}
      admin={actor.role === "MAIN_ADMIN"}
      canReadVouchers={actor.permissions.includes("voucher.read")}
    />
  );
}
