import assert from "node:assert/strict";
import test from "node:test";
import {
  formatIndianAmountInWords,
  formatRupees,
  getTodayInIndia,
  isVoucherDateAfterToday,
  parseAmountToPaise,
} from "./voucher-format";

test("uses India local date for new vouchers", () => {
  assert.equal(getTodayInIndia(new Date("2026-11-28T20:30:00.000Z")), "2026-11-29");
});

test("allows voucher dates through today but rejects future dates", () => {
  assert.equal(isVoucherDateAfterToday("2026-11-28", "2026-11-29"), false);
  assert.equal(isVoucherDateAfterToday("2026-11-29", "2026-11-29"), false);
  assert.equal(isVoucherDateAfterToday("2026-11-30", "2026-11-29"), true);
});

test("parses rupee amounts to paise without rounding", () => {
  assert.equal(parseAmountToPaise("1234.5"), 123450);
  assert.equal(parseAmountToPaise("0.09"), 9);
  assert.equal(parseAmountToPaise("12.345"), 0);
});

test("formats rupees with Indian digit grouping", () => {
  assert.equal(formatRupees(12345678), "1,23,45,678");
});

test("converts voucher totals to Indian currency words", () => {
  assert.equal(formatIndianAmountInWords(0), "Zero Rupees Only");
  assert.equal(
    formatIndianAmountInWords(12345),
    "One Hundred Twenty Three Rupees and Forty Five Paise Only",
  );
  assert.equal(
    formatIndianAmountInWords(12345678900),
    "Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Rupees Only",
  );
});