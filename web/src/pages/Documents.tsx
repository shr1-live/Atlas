import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { DocumentRecord } from "../api";
import { Link } from "react-router-dom";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { canAsk } from "../lib/askable";
import { formatDate, formatSize } from "../lib/format";
import { ACCEPT, ALLOWED_TEXT, uploadDepartments, uploadErrorMessage, validateUpload } from "../lib/upload";
import "../documents.css";

export { validateUpload };

const STATUS_LABEL: Record<string, string> = {
  ready: "Ready",
  flagged: "Flagged",
  processing: "Processing",
  failed: "Failed",
};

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
  const [org, setOrg] = useState(false);
  const isAdmin = me.role === "admin";
  const fileRef = useRef<HTMLInputElement | null>(null);

  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const token = ++latestLoad.current; // an older list must never overwrite a newer one
    setLoadError(null);
    try {
      const list = await api.ai.listDocuments();
      if (token === latestLoad.current) setDocs(list);
    } catch (e) {
      if (token === latestLoad.current) setLoadError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // Everyone uploads to their own departments; admins also to any department they can see. The API decides.
  const departments = useMemo(() => uploadDepartments(me, docs), [me, docs]);
  useEffect(() => {
    if (!department && departments.length === 1) setDepartment(departments[0].slug);
  }, [department, departments]);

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
        visibility: isAdmin && org ? "org" : "department",
      });
      setNotice(
        result.status === "flagged"
          ? `Uploaded ${result.title}. Flagged for review and excluded from answers.`
          : `Uploaded ${result.title}.`,
      );
      setTitle("");
      setDepartment(departments.length === 1 ? departments[0].slug : "");
      setOrg(false);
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
    <main id="main" className="docs-page">
      <h1>Documents</h1>
      <p className="muted page-lead">
        {isAdmin
          ? "Every document in the company. Atlas answers only from documents that are Ready."
          : "Documents you can read. Add documents for your own department; Atlas answers from them once they are Ready."}
      </p>
      <a className="btn btn-primary docs-jump" href="#doc-title">
        Add a document
      </a>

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
        <h2 id="list-h">{isAdmin ? "All documents" : "Documents you can read"}</h2>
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
              Upload a policy or guide with the form on this page. Once it is Ready, people can ask questions about it on the Ask page.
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
                    {((doc.status === "ready" && canAsk(me, doc)) || isAdmin || doc.mine) && (
                    <div className="document-actions">
                      {doc.status === "ready" && canAsk(me, doc) && (
                        <Link
                          className="btn btn-small"
                          to={`/ask?doc=${encodeURIComponent(doc.id)}`}
                          aria-label={`Ask about ${doc.title}`}
                        >
                          Ask about this
                        </Link>
                      )}
                      {(isAdmin || doc.mine) && (
                      <button
                        type="button"
                        className="btn btn-small btn-danger"
                        disabled={removing === doc.id}
                        onClick={() => void remove(doc)}
                        aria-label={`Remove ${doc.title}`}
                      >
                        {removing === doc.id ? "Removing" : "Remove"}
                      </button>
                      )}
                    </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="upload-h" className="card docs-add">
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
          {/* Title and department side by side on wide screens; they stack on phones */}
          <div className="row row-wide">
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
              {departments.length === 0 && (
                <span className="muted small">You are not in a department yet, so you cannot add documents. Ask your admin.</span>
              )}
            </div>
          </div>
          {isAdmin && (
            <label className="check">
              <input type="checkbox" checked={org} onChange={(e) => setOrg(e.target.checked)} />
              Share with the whole company
            </label>
          )}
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
                accept={ACCEPT}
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
          {uploadError !== null && <ErrorNotice error={uploadError} message={uploadErrorMessage(uploadError)} />}
          <button type="submit" className="btn btn-primary" disabled={uploading}>
            {uploading ? "Uploading" : "Upload document"}
          </button>
        </form>
      </section>
    </main>
  );
}
