import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_VOUCHER_COMPANY_NAME,
  getVoucherCompanyName,
} from "./voucher-company";

test("uses Krishna Hospitality for Shyamal outlet vouchers", () => {
  assert.equal(getVoucherCompanyName("Shyamal"), "Krishna Hospitality");
  assert.equal(getVoucherCompanyName(" SHYAMAL Outlet "), "Krishna Hospitality");
});

test("keeps the default company name for other outlets", () => {
  assert.equal(getVoucherCompanyName("Head Office"), DEFAULT_VOUCHER_COMPANY_NAME);
  assert.equal(getVoucherCompanyName(undefined), DEFAULT_VOUCHER_COMPANY_NAME);
});
