export const COVERS = 5;

/** Every department keeps one cover colour, so its documents are easy to spot. */
export function coverOf(department: string): number {
  let n = 0;
  for (const c of department.toLowerCase()) n = (n * 31 + c.charCodeAt(0)) % 9973;
  return n % COVERS;
}
