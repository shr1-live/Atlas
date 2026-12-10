import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { DOCUMENT_EXTENSIONS, MAX_DOCUMENT_BYTES, type DocumentRecord } from "../api";
import { Link } from "react-router-dom";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, formatSize } from "../lib/format";
import "../documents.css";

const STATUS_LABEL: Record<string, string> = {
  ready: "Ready",
  flagged: "Flagged",
  processing: "Processing",
  failed: "Failed",
};
const ALLOWED_TEXT = `Allowed: ${DOCUMENT_EXTENSIONS.map((e) => `.${e}`).join(", ")}. Up to ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB`;

export function validateUpload(file: File | null, department: string): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!file) {
    errs.file = "Choose a file.";
  } else {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext))
      errs.file = "Choose a .txt, .md, .pdf or .docx file.";
    else if (file.size > MAX_DOCUMENT_BYTES) errs.file = "The file must be 2 MB or smaller.";
  }
  if (!department) errs.department = "Choose a department.";
  return errs;
}

export function Documents() {
  const { api, me } = useApp();
  const [docs, setDocs] = useState<DocumentRecord[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<unknown>(null);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    if (me.role !== "admin") return;
    const token = ++latestLoad.current; // an older list must never overwrite a newer one
    setLoadError(null);
    try {
      const list = await api.ai.listDocuments();
      if (token === latestLoad.current) setDocs(list);
    } catch (e) {
      if (token === latestLoad.current) setLoadError(e);
    }
  }, [api, me.role]);

  useEffect(() => {
    void load();
  }, [load]);

  const departments = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const d of me.departments) bySlug.set(d.slug, d.name);
    for (const d of docs ?? []) if (d.department && !bySlug.has(d.department)) bySlug.set(d.department, d.department);
    return [...bySlug].map(([slug, name]) => ({ slug, name }));
  }, [docs, me.departments]);

  if (me.role !== "admin") {
    return (
      <main id="main">
        <h1>Documents</h1>
        <p className="notice notice-forbidden" role="alert">
          Documents are for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  const fileProblem = file ? validateUpload(file, "x").file : undefined;
  const needle = query.trim().toLowerCase();
  const visibleDocs = (docs ?? []).filter(
    (d) => !needle || d.title.toLowerCase().includes(needle) || d.department.toLowerCase().includes(needle),
  );

  function pickFile(f: File | null) {
    setFile(f);
    setShowErrors(false);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer?.files?.[0];
    if (!dropped) return;
    if (fileRef.current) {
      try {
        const dt = new DataTransfer();
        dt.items.add(dropped);
        fileRef.current.files = dt.files;
      } catch {
        /* the chosen file is still kept in state */
      }
    }
    pickFile(dropped);
  }

  const errs = showErrors ? validateUpload(file, department) : {};
  const errList = Object.entries(errs);

  async function upload(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (Object.keys(validateUpload(file, department)).length > 0 || !file) return;
    setUploadError(null);
    setNotice(null);
    setUploading(true);
    try {
      const result = await api.ai.uploadDocument({
        file,
        department,
        title: title.trim() || undefined,
      });
      setNotice(
        result.status === "flagged"
          ? `Uploaded ${result.title}. Flagged for review and excluded from answers.`
          : `Uploaded ${result.title}.`,
      );
      setTitle("");
      setDepartment("");
      setFile(null);
      setShowErrors(false);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (e) {
      setUploadError(e);
    } finally {
      setUploading(false);
    }
  }

  async function remove(doc: DocumentRecord) {
    if (!window.confirm(`Remove "${doc.title}"? This cannot be undone.`)) return;
    setRemoving(doc.id);
    setRemoveError(null);
    setNotice(null);
    try {
      await api.ai.deleteDocument(doc.id);
      setNotice(`Removed ${doc.title}.`);
      await load();
    } catch (e) {
      setRemoveError(e);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <main id="main">
      <h1>Documents</h1>

      <section aria-labelledby="upload-h" className="card">
        <h2 id="upload-h">Upload document</h2>
        <form onSubmit={(e) => void upload(e)} aria-label="Upload document" className="stack" noValidate>
          {errList.length > 0 && (
            <div className="notice notice-error" role="alert" tabIndex={-1}>
              <p className="notice-title">Fix the upload form</p>
              <ul>
                {errList.map(([field, message]) => (
                  <li key={field}>{message}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="field">
            <label htmlFor="doc-title">Title (optional)</label>
            <input
              id="doc-title"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="doc-department">Department</label>
            <select
              id="doc-department"
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setShowErrors(false);
              }}
              aria-invalid={errs.department ? true : undefined}
              aria-describedby={errs.department ? "department-err" : undefined}
            >
              <option value="">Choose a department</option>
              {departments.map((d) => (
                <option key={d.slug} value={d.slug}>
                  {d.name}
                </option>
              ))}
            </select>
            {errs.department && (
              <span id="department-err" className="field-error">
                {errs.department}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor="doc-file">File</label>
            <div
              className={`dropzone docs-drop${dragOver ? " is-over" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
            >
              <p className="docs-drop-text">Drag a file here, or choose one below.</p>
              <input
                ref={fileRef}
                id="doc-file"
                type="file"
                accept={DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                aria-invalid={errs.file || fileProblem ? true : undefined}
                aria-describedby={errs.file || fileProblem ? "file-hint file-picked file-err" : "file-hint file-picked"}
              />
              <span id="file-hint" className="muted small">
                {ALLOWED_TEXT}
              </span>
              <span id="file-picked" className="picked small" aria-live="polite">
                {file ? `Chosen file: ${file.name} (${formatSize(file.size)})` : "No file chosen."}
              </span>
            </div>
            {(errs.file || fileProblem) && (
              <span id="file-err" className="field-error">
                {errs.file ?? fileProblem}
              </span>
            )}
          </div>
          {uploadError !== null && <ErrorNotice error={uploadError} />}
          <button type="submit" className="btn btn-primary" disabled={uploading}>
            {uploading ? "Uploading" : "Upload document"}
          </button>
        </form>
      </section>

      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
          {notice.startsWith("Uploaded") && !notice.includes("Flagged") && (
            <>
              {" "}
              <Link to="/ask" className="btn btn-primary">
                Ask a question now
              </Link>
            </>
          )}
        </p>
      )}
      {removeError !== null && <ErrorNotice error={removeError} />}

      <section aria-labelledby="list-h">
        <h2 id="list-h">All documents</h2>
        {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}
        {!docs && !loadError && (
          <>
            <p role="status">Loading documents</p>
            <div className="skeleton" aria-hidden="true" />
          </>
        )}
        {docs && docs.length === 0 && (
          <div className="empty-state docs-empty">
            <h3>No documents yet</h3>
            <p className="muted">
              Upload a policy or guide above. Once it is Ready, people can ask questions about it on the Ask page.
            </p>
          </div>
        )}
        {docs && docs.length > 0 && (
          <>
            <div className="toolbar">
              <div className="field">
                <label htmlFor="doc-search">Search documents</label>
                <input
                  id="doc-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Title or department"
                  autoComplete="off"
                />
              </div>
              <p className="muted small docs-count" role="status">
                Showing {visibleDocs.length} of {docs.length}
              </p>
            </div>
            {visibleDocs.length === 0 && (
              <div className="empty-state docs-empty">
                <p>No documents match your search. Try a different title or department.</p>
              </div>
            )}
            {visibleDocs.length > 0 && (
              <ul className="document-list" aria-label="Documents">
                {visibleDocs.map((doc) => (
                  <li key={doc.id} className="document-item">
                    <div className="document-head">
                      <h3 className="document-title">{doc.title}</h3>
                      <span className={`chip chip-${doc.status}`}>
                        Status: {STATUS_LABEL[doc.status] ?? "Ready"}
                      </span>
                    </div>
                    <p className="docs-meta">
                      <span className="chip docs-dept">{doc.department}</span>
                      {typeof doc.size_bytes === "number" && <span>{formatSize(doc.size_bytes)}</span>}
                      <span>Added {formatDate(doc.created_at.slice(0, 10))}</span>
                    </p>
                    {doc.status === "flagged" && doc.flag_reasons && doc.flag_reasons.length > 0 && (
                      <p className="muted small">Review reasons: {doc.flag_reasons.join(", ")}</p>
                    )}
                    <div className="document-actions">
                      <button
                        type="button"
                        className="btn btn-small btn-danger"
                        disabled={removing === doc.id}
                        onClick={() => void remove(doc)}
                        aria-label={`Remove ${doc.title}`}
                      >
                        {removing === doc.id ? "Removing" : "Remove"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </main>
  );
}
