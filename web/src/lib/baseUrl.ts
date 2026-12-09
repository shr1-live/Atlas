/** A service address from a VITE_ setting: no trailing slash, and no trailing /api/v1 (the client adds the path itself). */
export function serviceBase(value: string | undefined): string {
  return (value ?? "").trim().replace(/\/+$/, "").replace(/\/api\/v1$/i, "");
}
