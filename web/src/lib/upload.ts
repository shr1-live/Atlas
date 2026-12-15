import { ApiError, DOCUMENT_EXTENSIONS, MAX_DOCUMENT_BYTES, MAX_PDF_BYTES, type DocumentRecord, type Me } from "../api";

export const ALLOWED_TEXT = `Allowed: ${DOCUMENT_EXTENSIONS.map((e) => `.${e}`).join(", ")}. Up to ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB, PDF up to ${MAX_PDF_BYTES / (1024 * 1024)} MB`;
export const ACCEPT = DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(",");

/** Checks done in the browser before an upload. The AI service checks everything again. */
export function validateUpload(file: File | null, department: string): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!file) {
    errs.file = "Choose a file.";
  } else {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) errs.file = "Choose a .txt, .md, .pdf or .docx file.";
    else if (ext === "pdf" ? file.size > MAX_PDF_BYTES : file.size > MAX_DOCUMENT_BYTES)
      errs.file = ext === "pdf" ? "A PDF must be 10 MB or smaller." : "The file must be 2 MB or smaller.";
  }
  if (!department) errs.department = "Choose a department.";
  return errs;
}

/**
 * Departments a person may upload to. Everyone: their own departments. Admins: also every department seen on a
 * document they can list. This only shapes the form; the API decides.
 */
export function uploadDepartments(me: Me, docs: DocumentRecord[] | null): { slug: string; name: string }[] {
  const bySlug = new Map<string, string>();
  for (const d of me.departments) bySlug.set(d.slug, d.name);
  if (me.role === "admin")
    for (const d of docs ?? []) if (d.department && !bySlug.has(d.department)) bySlug.set(d.department, d.department);
  return [...bySlug].map(([slug, name]) => ({ slug, name }));
}

/** A failed upload with no answer from the server (status 0) is almost always the free host waking up. */
export function uploadErrorMessage(err: unknown): string | undefined {
  return err instanceof ApiError && err.status === 0
    ? "Could not reach Atlas. The server may be waking up; try again in a minute."
    : undefined;
}
