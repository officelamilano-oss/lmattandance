export function compareEmployeeSequence(
  left: { employeeCode: string; employeeCodeNormalized?: string },
  right: { employeeCode: string; employeeCodeNormalized?: string },
) {
  const leftCode = left.employeeCodeNormalized || left.employeeCode;
  const rightCode = right.employeeCodeNormalized || right.employeeCode;
  return (
    leftCode.localeCompare(rightCode, undefined, {
      numeric: true,
      sensitivity: "base",
    }) ||
    left.employeeCode.localeCompare(right.employeeCode, undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );
}
