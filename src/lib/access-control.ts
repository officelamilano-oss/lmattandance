import type { Permission, UserRole } from "@/lib/models";

export const designationPermissionGroups: Array<{
  title: string;
  permissions: Array<{ value: Permission; label: string }>;
}> = [
  {
    title: "Dashboard",
    permissions: [{ value: "dashboard.read", label: "View dashboard" }],
  },
  {
    title: "Attendance",
    permissions: [
      { value: "attendance.read", label: "View attendance" },
      {
        value: "attendance.write",
        label: "Mark attendance and use Face Attendance Kiosk",
      },
      { value: "attendance.submit", label: "Submit and lock attendance" },
      { value: "attendance.unlock", label: "Unlock submitted attendance" },
    ],
  },
  {
    title: "Employees",
    permissions: [
      { value: "employees.read", label: "View employees" },
      { value: "employees.create", label: "Add employees" },
      { value: "employees.update", label: "Edit employees" },
      { value: "employees.deactivate", label: "Deactivate employees" },
      { value: "employees.shift.manage", label: "Manage employee shifts" },
      { value: "employees.face.manage", label: "Manage face enrollment" },
    ],
  },
  {
    title: "Advances",
    permissions: [
      { value: "advances.read", label: "View advances" },
      { value: "advances.write", label: "Record advances" },
      { value: "advances.approve", label: "Approve advances" },
    ],
  },
  {
    title: "Monthly salary",
    permissions: [
      { value: "salary.read", label: "View salary, payroll and loans" },
      { value: "salary.generate", label: "Generate payroll" },
      { value: "salary.adjust", label: "Adjust payroll" },
      { value: "salary.approve", label: "Approve payroll" },
      { value: "salary.pay", label: "Mark payroll as paid" },
    ],
  },
  {
    title: "Uniform deductions",
    permissions: [
      { value: "uniforms.manage", label: "Manage uniform deductions" },
    ],
  },
  {
    title: "Reports",
    permissions: [{ value: "reports.export", label: "View and export reports" }],
  },
  {
    title: "Vouchers",
    permissions: [
      { value: "voucher.read", label: "View outlet vouchers" },
      {
        value: "voucher.create",
        label: "Create outlet vouchers and submit for approval",
      },
    ],
  },
  {
    title: "Face attendance",
    permissions: [
      { value: "face.reports.read", label: "View Face Attendance Reports" },
    ],
  },
  {
    title: "About Us",
    permissions: [{ value: "about.read", label: "View About Us" }],
  },
  {
    title: "Notes",
    permissions: [{ value: "notes.hide", label: "Show Notes to this user" }],
  },
];

export function isPermissionToggleOn(
  permission: Permission,
  permissions: readonly Permission[],
) {
  return permission === "notes.hide"
    ? !permissions.includes("notes.hide")
    : permissions.includes(permission);
}

export function setPermissionToggle(
  permission: Permission,
  permissions: readonly Permission[],
  enabled: boolean,
): Permission[] {
  const withoutPermission = permissions.filter((value) => value !== permission);
  if (permission === "notes.hide")
    return enabled
      ? withoutPermission
      : [...withoutPermission, "notes.hide"];
  return enabled ? [...withoutPermission, permission] : withoutPermission;
}

export function canViewNotes(
  role: UserRole,
  permissions: readonly Permission[],
) {
  return role === "MAIN_ADMIN" || !permissions.includes("notes.hide");
}

export const designationOnlyPermissionSet = new Set<Permission>(["about.read"]);

export const mainAdminPermissionValues = [
  "outlets.manage",
  "access.manage",
  "settings.manage",
  "audit.read",
  "voucher.approve",
  "voucher.download",
  "voucher.print",
  "voucher.import",
  "voucher.settings",
  "voucher.export",
] as const satisfies readonly [Permission, ...Permission[]];

export const allPermissionValues = Array.from(
  new Set<Permission>([
    ...designationPermissionGroups.flatMap((group) =>
      group.permissions.map((permission) => permission.value),
    ),
    "voucher.submit",
    ...mainAdminPermissionValues,
  ]),
) as [Permission, ...Permission[]];

const mainAdminPermissionSet = new Set<Permission>(mainAdminPermissionValues);

export const staffPermissionValues = allPermissionValues.filter(
  (permission) => !mainAdminPermissionSet.has(permission),
) as [Permission, ...Permission[]];
export const staffPermissionSet = new Set<Permission>(staffPermissionValues);

export const legacyOutletDefaultPermissions: Permission[] = [
  "dashboard.read",
  "attendance.read",
  "attendance.write",
  "attendance.submit",
  "voucher.read",
  "voucher.create",
  "voucher.submit",
];

export const adminOnlyPages = [
  { title: "Loans" },
  { title: "Active logs" },
  { title: "Outlets", permission: "outlets.manage" },
  { title: "Access management", permission: "access.manage" },
  { title: "Settings", permission: "settings.manage" },
] as const;
