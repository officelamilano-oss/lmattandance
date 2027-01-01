import { z } from "zod";
import { dateOnlySchema, monthSchema, objectIdSchema } from "./common";
import {
  designationOnlyPermissionSet,
  allPermissionValues,
  staffPermissionSet,
  staffPermissionValues,
} from "@/lib/access-control";
import { isVoucherDateAfterToday } from "@/lib/voucher-format";

export const employeeSchema = z.object({
  employeeCode: z.string().trim().min(1).max(30),
  fullName: z.string().trim().min(2).max(120),
  dateOfJoining: dateOnlySchema,
  dateOfBirth: dateOnlySchema.nullable().optional(),
  gender: z.enum(["MALE", "FEMALE"]).nullable().optional(),
  designation: z.string().trim().min(1).max(80),
  designationKey: z.string().trim().max(80).nullable().optional(),
  designationGroup: z.enum(["HEAD_OFFICE", "OUTLET"]).nullable().optional(),
  employmentType: z.enum(["FULL_TIME", "PART_TIME"]).default("FULL_TIME"),
  shiftDurationHours: z.number().finite().min(0.5).max(24).optional(),
  mobile: z.preprocess(
    (value) => (value === "" ? null : value),
    z.string().trim().min(7).max(20).nullable().optional(),
  ),
  outletId: objectIdSchema,
  monthlyBaseSalary: z.number().finite().min(0).max(100_000_000),
  salaryMethod: z.enum(["FIXED_30_DAYS", "CALENDAR_DAYS", "WORKING_DAYS_26"]),
  pfEnabled: z.boolean(),
  employeePfPercent: z.number().min(0).max(100),
  employerPfPercent: z.number().min(0).max(100),
  esiEnabled: z.boolean().optional().default(false),
  esiPercent: z.number().min(0).max(100).optional().default(0.75),
  notes: z.string().trim().max(1000).optional().default(""),
  beneficiaryName: z.string().trim().max(120).nullable().optional(),
  bankName: z.string().trim().max(120).nullable().optional(),
  branchName: z.string().trim().max(120).nullable().optional(),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{9,18}$/, "Account number must contain 9 to 18 digits.")
    .nullable()
    .optional(),
  ifscCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter a valid IFSC code.")
    .nullable()
    .optional(),
  panNumber: z
    .string()
    .trim()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, "Enter PAN in the format AAAAA9999A.")
    .nullable()
    .optional(),
  aadhaarNumber: z
    .string()
    .trim()
    .regex(/^\d{12}$/, "Aadhaar number must contain exactly 12 digits.")
    .nullable()
    .optional(),
  drivingLicenceNumber: z.string().trim().max(40).nullable().optional(),
}).superRefine((employee, context) => {
  if (!employee.dateOfBirth) return;
  if (employee.dateOfBirth >= employee.dateOfJoining) {
    context.addIssue({
      code: "custom",
      path: ["dateOfBirth"],
      message: "Date of birth must be before the joining date.",
    });
    return;
  }
  const [birthYear, birthMonth, birthDay] = employee.dateOfBirth
    .split("-")
    .map(Number);
  const [joinYear, joinMonth, joinDay] = employee.dateOfJoining
    .split("-")
    .map(Number);
  let age = joinYear - birthYear;
  if (
    joinMonth < birthMonth ||
    (joinMonth === birthMonth && joinDay < birthDay)
  )
    age -= 1;
  if (age < 18)
    context.addIssue({
      code: "custom",
      path: ["dateOfBirth"],
      message: "Employee must be at least 18 on the joining date.",
    });
});

export const employeeShiftSchema = z
  .object({
    shiftStartTime: z.preprocess(
      (value) => (value === "" || value === null ? undefined : value),
      z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    ),
    shiftEndTime: z.preprocess(
      (value) => (value === "" || value === null ? undefined : value),
      z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    ),
    shiftDurationHours: z
      .number()
      .finite()
      .min(0.5)
      .max(24)
      .nullable()
      .optional(),
  })
  .refine(
    (shift) =>
      Boolean(shift.shiftStartTime) === Boolean(shift.shiftEndTime) &&
      (!shift.shiftStartTime ||
        !shift.shiftEndTime ||
        shift.shiftStartTime !== shift.shiftEndTime),
    {
      message: "Enter both shift times, or leave both empty.",
      path: ["shiftEndTime"],
    },
  );

export const outletEmployeeRequiredDetailsSchema = z.object({
  gender: z.enum(["MALE", "FEMALE"]),
});

export const attendanceSchema = z.object({
  outletId: objectIdSchema,
  date: dateOnlySchema,
  entries: z
    .array(
      z.object({
        employeeId: objectIdSchema,
        status: z.enum(["P", "A", "WO", "HD"]),
      }),
    )
    .max(500),
  clearEmployeeIds: z.array(objectIdSchema).max(500).optional().default([]),
  versions: z
    .array(
      z.object({
        employeeId: objectIdSchema,
        updatedAt: z.iso.datetime().nullable(),
      }),
    )
    .max(500)
    .optional()
    .default([]),
  reason: z.string().trim().max(500).optional(),
});

const maxVoucherAmountPaise = 10_000_000_000;

export const voucherInputSchema = z
  .object({
    voucherNo: z.string().trim().min(1).max(80),
    voucherDate: dateOnlySchema,
    receivedFrom: z.string().trim().max(200).default(""),
    onAccountOf: z.string().trim().max(200).default(""),
    name: z.string().trim().max(120).default(""),
    wordsAuto: z.boolean().default(true),
    wordsManual: z.string().trim().max(500).nullable().default(null),
    rows: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(80),
          lineNo: z.number().int().min(1).max(8),
          details: z.string().trim().max(500),
          amountPaise: z
            .number()
            .int()
            .min(0)
            .max(maxVoucherAmountPaise),
        }),
      )
      .min(1)
      .max(8),
    receivedBy: z.string().trim().max(120).default(""),
    approvedByLabel: z.string().trim().max(120).default(""),
    showSignature: z.boolean().default(true),
  })
  .superRefine((voucher, context) => {
    if (isVoucherDateAfterToday(voucher.voucherDate)) {
      context.addIssue({
        code: "custom",
        path: ["voucherDate"],
        message: "Voucher date cannot be in the future.",
      });
    }
    if (!voucher.rows.some((row) => row.amountPaise > 0)) {
      context.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Add at least one amount greater than zero.",
      });
    }
    for (const [index, row] of voucher.rows.entries()) {
      if (row.amountPaise > 0 && !row.details) {
        context.addIssue({
          code: "custom",
          path: ["rows", index, "details"],
          message: "Details are required when an amount is entered.",
        });
      }
    }
    const total = voucher.rows.reduce((sum, row) => sum + row.amountPaise, 0);
    if (!Number.isSafeInteger(total) || total > maxVoucherAmountPaise) {
      context.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Voucher total exceeds the allowed amount.",
      });
    }
  });

export const advanceSchema = z.object({
  employeeId: objectIdSchema,
  outletId: objectIdSchema,
  date: dateOnlySchema,
  amount: z.number().finite().positive().max(10_000_000),
  givenBy: z.string().trim().min(2).max(120),
  reference: z.string().trim().min(2).max(200),
  reason: z.string().trim().min(2).max(1000),
});

const loanMoney = (minimum: number) =>
  z.preprocess(
    (value) =>
      typeof value === "string"
        ? value.trim() === ""
          ? Number.NaN
          : Number(value)
        : value,
    z
      .number()
      .finite()
      .min(minimum)
      .max(10_000_000)
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7,
        "Use no more than two decimal places.",
      ),
  );
const loanInstallmentCount = z.preprocess(
  (value) =>
    typeof value === "string"
      ? value.trim() === ""
        ? Number.NaN
        : Number(value)
      : value,
  z.number().finite().int().positive().max(600),
);

export const loanSchema = z.object({
  employeeId: objectIdSchema,
  outletId: objectIdSchema,
  totalAmount: loanMoney(0.01),
  monthlyDeductionAmount: loanMoney(0.01),
  deductionStartMonth: monthSchema,
  repaymentMethod: z
    .enum(["FIXED_AMOUNT", "FIXED_INSTALLMENTS", "DATE_RANGE"])
    .default("FIXED_AMOUNT"),
  installmentCount: loanInstallmentCount.optional(),
  deductionEndMonth: monthSchema.optional(),
  notes: z.string().trim().max(1000).default(""),
}).superRefine((input, context) => {
  if (
    input.repaymentMethod === "FIXED_INSTALLMENTS" &&
    input.installmentCount === undefined
  )
    context.addIssue({
      code: "custom",
      path: ["installmentCount"],
      message: "Enter the number of monthly installments.",
    });
  if (
    input.repaymentMethod === "DATE_RANGE" &&
    (!input.deductionEndMonth ||
      input.deductionEndMonth < input.deductionStartMonth)
  )
    context.addIssue({
      code: "custom",
      path: ["deductionEndMonth"],
      message: "End month must be on or after the deduction start month.",
    });
});

export const loanTermsSchema = z.object({
  monthlyDeductionAmount: loanMoney(0.01),
  deductionStartMonth: monthSchema,
  repaymentMethod: z
    .enum(["FIXED_AMOUNT", "FIXED_INSTALLMENTS", "DATE_RANGE"])
    .default("FIXED_AMOUNT"),
  installmentCount: loanInstallmentCount.optional(),
  deductionEndMonth: monthSchema.optional(),
  notes: z.string().trim().max(1000).default(""),
}).superRefine((input, context) => {
  if (
    input.repaymentMethod === "FIXED_INSTALLMENTS" &&
    input.installmentCount === undefined
  )
    context.addIssue({
      code: "custom",
      path: ["installmentCount"],
      message: "Enter the number of monthly installments.",
    });
  if (
    input.repaymentMethod === "DATE_RANGE" &&
    (!input.deductionEndMonth ||
      input.deductionEndMonth < input.deductionStartMonth)
  )
    context.addIssue({
      code: "custom",
      path: ["deductionEndMonth"],
      message: "End month must be on or after the deduction start month.",
    });
});

export const outletSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^OUT\d{2}$/),
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().max(300).default(""),
  city: z.string().trim().max(100).default(""),
  managerName: z.string().trim().max(120).default(""),
  contactPhone: z.string().trim().max(20).default(""),
  active: z.boolean().default(false),
  weekly_off_count: z.number().int().min(0).max(7).default(3),
});

const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters.")
  .max(72, "Password is too long.")
  .refine((password) => new TextEncoder().encode(password).length <= 72, "Password is too long.");

export const userProvisionSchema = z
  .object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(2).max(120),
    password: passwordSchema.optional(),
    role: z.enum(["MAIN_ADMIN", "CO_ADMIN", "OUTLET_USER"]),
    outletIds: z.array(objectIdSchema).max(100).default([]),
    designationId: objectIdSchema.optional(),
    permissions: z
      .array(z.enum(allPermissionValues))
      .max(allPermissionValues.length)
      .default([]),
    active: z.boolean(),
  })
  .superRefine((input, context) => {
    if (input.role !== "MAIN_ADMIN") {
      for (const permission of input.permissions) {
        if (!staffPermissionSet.has(permission))
          context.addIssue({
            code: "custom",
            path: ["permissions"],
            message: `${permission} is restricted to MAIN_ADMIN.`,
          });
      }
      if (
        !input.designationId &&
        input.permissions.some((permission) =>
          designationOnlyPermissionSet.has(permission),
        )
      )
        context.addIssue({
          code: "custom",
          path: ["permissions"],
          message: "About Us access can only be granted through a designation.",
        });
    }
    if (input.role === "MAIN_ADMIN" && input.designationId)
      context.addIssue({
        code: "custom",
        path: ["designationId"],
        message: "MAIN_ADMIN accounts cannot use a designation template.",
      });
  });

export const designationSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).default(""),
  permissions: z
    .array(z.enum(staffPermissionValues))
    .max(30)
    .refine(
      (permissions) => new Set(permissions).size === permissions.length,
      "Permissions must not contain duplicates.",
    ),
});
