const SMALL_NUMBER_WORDS = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS_WORDS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

const INDIAN_SCALES = [
  "Thousand",
  "Lakh",
  "Crore",
  "Arab",
  "Kharab",
  "Neel",
  "Padma",
];

export function getTodayInIndia(date: Date = new Date()): string {
  const dateValues = { year: "", month: "", day: "" };
  for (const part of new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Kolkata",
    year: "numeric",
  }).formatToParts(date)) {
    if (part.type === "year" || part.type === "month" || part.type === "day") {
      dateValues[part.type] = part.value;
    }
  }
  return `${dateValues.year}-${dateValues.month}-${dateValues.day}`;
}

export function isVoucherDateAfterToday(
  voucherDate: string,
  today: string = getTodayInIndia(),
): boolean {
  return voucherDate > today;
}

function underHundredWords(value: number): string {
  if (value < 20) return SMALL_NUMBER_WORDS[value];
  const tens = TENS_WORDS[Math.floor(value / 10)];
  const ones = value % 10;
  return ones ? `${tens} ${SMALL_NUMBER_WORDS[ones]}` : tens;
}

function underThousandWords(value: number): string {
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(`${SMALL_NUMBER_WORDS[hundreds]} Hundred`);
  if (remainder) parts.push(underHundredWords(remainder));
  return parts.join(" ");
}

function indianNumberWords(value: number): string {
  if (value === 0) return SMALL_NUMBER_WORDS[0];

  const parts: string[] = [];
  const lastThreeDigits = value % 1000;
  if (lastThreeDigits) parts.push(underThousandWords(lastThreeDigits));

  let remaining = Math.floor(value / 1000);
  let scaleIndex = 0;
  while (remaining > 0) {
    const group = remaining % 100;
    if (group) {
      const scale = INDIAN_SCALES[scaleIndex];
      parts.unshift(
        `${underHundredWords(group)}${scale ? ` ${scale}` : ""}`,
      );
    }
    remaining = Math.floor(remaining / 100);
    scaleIndex += 1;
  }

  return parts.join(" ");
}

export function parseAmountToPaise(value: string): number {
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return 0;

  const rupees = Number(match[1]);
  if (!Number.isSafeInteger(rupees)) return 0;

  const paise = Number((match[2] ?? "").padEnd(2, "0"));
  const totalPaise = rupees * 100 + paise;
  return Number.isSafeInteger(totalPaise) ? totalPaise : 0;
}

export function formatRupees(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatIndianAmountInWords(totalPaise: number): string {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
    throw new RangeError("Voucher amount must be a non-negative safe integer.");
  }

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const paiseWords = paise
    ? ` and ${underHundredWords(paise)} Paise`
    : "";
  return `${indianNumberWords(rupees)} Rupees${paiseWords} Only`;
}