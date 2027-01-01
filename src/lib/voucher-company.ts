export const DEFAULT_VOUCHER_COMPANY_NAME = "MFW FOODS PRIVATE LIMITED";

export function getVoucherCompanyName(outletName?: string) {
  return outletName?.trim().toLocaleLowerCase("en-IN").includes("shyamal")
    ? "Krishna Hospitality"
    : DEFAULT_VOUCHER_COMPANY_NAME;
}
