import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { DocumentRecord, ReviewInput } from "../api";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DocCode } from "../components/DocCode";
import { TopicCheck } from "../components/TopicCheck";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { canAsk } from "../lib/askable";
import { coverOf } from "../lib/cover";
import { formatDate, formatSize, todayIso } from "../lib/format";
import { addSamples, missingSamples } from "../lib/samples";
import { ACCEPT, ALLOWED_TEXT, uploadDepartments, uploadErrorMessage, validateUpload } from "../lib/upload";
import "../documents.css";

export { validateUpload };

const STATUS_LABEL: Record<string, string> = {
  ready: "Ready",
  flagged: "Flagged",
  processing: "Processing",
  failed: "Failed",
};

/** Admin: who keeps the document right, until when it holds, and "I checked it today". */
function ReviewForm({ doc, onSave, onClose }: { doc: DocumentRecord; onSave: (b: ReviewInput) => Promise<void>; onClose: () => void }) {
  const [owner, setOwner] = useState(doc.owner ?? "");
  const [by, setBy] = useState(doc.review_by ?? "");
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const past = confirm && by !== "" && by < todayIso();
  async function save(e: FormEvent) {
    e.preventDefault();
    if (past) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ owner: owner.trim() || null, review_by: by || null, confirm });
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }
  return (
    <form className="review-form" aria-label={`Review ${doc.title}`} onSubmit={(e) => void save(e)}>
      <div className="row row-wide">
        <div className="field">
          <label htmlFor={`owner-${doc.id}`}>Owner</label>
          <input id={`owner-${doc.id}`} value={owner} maxLength={80} autoFocus placeholder="A person or a team" onChange={(e) => setOwner(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`by-${doc.id}`}>Check again by</label>
          <input
            id={`by-${doc.id}`}
            type="date"
            value={by}
            onChange={(e) => setBy(e.target.value)}
            aria-invalid={past ? true : undefined}
            aria-describedby={past ? `by-err-${doc.id}` : undefined}
          />
          {past && (
            <span id={`by-err-${doc.id}`} className="field-error" role="alert">
              Choose today or a later day.
            </span>
          )}
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
        I read this document and it is right today
      </label>
      {error !== null && <ErrorNotice error={error} />}
      <div className="document-actions">
        <button type="submit" className="btn btn-small btn-primary" disabled={saving}>
          {saving ? "Saving" : "Save review"}
        </button>
        <button type="button" className="btn btn-small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A missing topic that this visit is for: the person came from "Add a document" on the Missing topics page. */
interface Topic {
  key: string;
  question: string;
}
const needsReview = (d: DocumentRecord) => d.status === "flagged" || d.review === "overdue";

export function Documents() {
  const place = useLocation();
  const navigate = useNavigate();
  const [topic, setTopic] = useState<Topic | null>((place.state as { topic?: Topic } | null)?.topic ?? null);
  // Taken once. It must not stay in the history of the tab: not for a reload, and not for the next person who signs in here.
  useEffect(() => {
    if (place.state) navigate({ pathname: place.pathname, search: place.search }, { replace: true, state: null });
  }, []);
  /** The document for the topic is in: now it can be asked again. */
  const [topicReady, setTopicReady] = useState(false);
  const [params, setParams] = useSearchParams();
  const reviewOnly = params.get("show") === "review";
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
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState("");
  const [org, setOrg] = useState(false);
  const [sampling, setSampling] = useState("");
  const isAdmin = me.role === "admin";
  const codes = isAdmin && !!api.local?.startBuild; // building is for the admin at the computer, as by voice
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
    (d) => (!isAdmin || !reviewOnly || needsReview(d)) && (!needle || d.title.toLowerCase().includes(needle) || d.department.toLowerCase().includes(needle)),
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
      const scanned = result.scanned_pages
        ? ` ${result.scanned_pages === 1 ? "1 page was a picture" : `${result.scanned_pages} pages were pictures`}, so Atlas read the text from the image. Open the answer's source and check names and numbers.`
        : "";
      const unread = result.unread_pages
        ? ` ${result.unread_pages === 1 ? "1 page" : `${result.unread_pages} pages`} could not be read and will not be searched. Split the file, or upload one with real text.`
        : "";
      setNotice(
        result.status === "flagged"
          ? `Uploaded ${result.title}. Flagged for review and excluded from answers.`
          : `Uploaded ${result.title}.${scanned}${unread}`,
      );
      if (topic && result.status !== "flagged") setTopicReady(true);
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

  async function fill() {
    setRemoveError(null);
    setNotice(null);
    try {
      const r = await addSamples(api, docs ?? [], departments, (i, of) => setSampling(`Adding ${i} of ${of}`));
      setNotice(
        `Uploaded ${r.added} sample documents.${r.flagged ? ` ${r.flagged} more wait for your review and are not in answers yet.` : ""}${r.already ? ` ${r.already} were already here under another title.` : ""}`,
      );
    } catch (e) {
      setRemoveError(e);
    } finally {
      setSampling("");
      await load(); // also after an error: some of them can be in
    }
  }

  /** Keyboard focus goes back to the button that opened the form. */
  function closeReview(id: string) {
    setReviewing(null);
    document.getElementById(`review-btn-${id}`)?.focus();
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

      {topic && isAdmin && (
        <section className="topic-card" aria-label="Missing topic">
          <p>
            <small>{topicReady ? "The document is in. Does it answer the question?" : "You are adding a document for:"}</small>
            <b>{topic.question}</b>
          </p>
          <div className="document-actions">
            {topicReady && (
              <TopicCheck
                primary
                topicKey={topic.key}
                question={topic.question}
                onCovered={() => {
                  setNotice("Covered. The next person who asks gets the answer.");
                  setTopic(null);
                }}
              />
            )}
            <Link className="btn btn-small" to="/admin/gaps">
              Back to missing topics
            </Link>
          </div>
        </section>
      )}
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
          {!(topic && isAdmin) && notice.startsWith("Uploaded") && !notice.includes("Flagged") && (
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
              {isAdmin && (docs.some(needsReview) || reviewOnly) && (
                <div className="seg" role="group" aria-label="Show">
                  <button type="button" aria-pressed={!reviewOnly} onClick={() => setParams({}, { replace: true })}>
                    All
                  </button>
                  <button type="button" aria-pressed={reviewOnly} onClick={() => setParams({ show: "review" }, { replace: true })}>
                    Needs review ({docs.filter(needsReview).length})
                  </button>
                </div>
              )}
              <p className="muted small docs-count" role="status">
                Showing {visibleDocs.length} of {docs.length}
              </p>
            </div>
            {codes && visibleDocs.length > 0 && (
              <p className="muted small">
                “Turn into code” makes a small app with tests from a document, in one click. The text of the document goes to the AI that Atlas Fixer uses: Claude gets it over the internet, a local model keeps it on this computer.
              </p>
            )}
            {visibleDocs.length === 0 && (
              <div className="empty-state docs-empty">
                <p>{reviewOnly && !needle ? "Nothing needs a review." : "No documents match your search. Try a different title or department."}</p>
              </div>
            )}
            {visibleDocs.length > 0 && (
              <ul className="document-list" aria-label="Documents">
                {visibleDocs.map((doc) => (
                  <li key={doc.id} className="document-item">
                    <div className="document-head">
                      <span className={`cover-chip cover-${coverOf(doc.department)}`} aria-hidden="true" />
                      <h3 className="document-title">{doc.title}</h3>
                      <span className={`chip chip-${doc.status}`}>
                        Status: {STATUS_LABEL[doc.status] ?? "Ready"}
                      </span>
                    </div>
                    <p className="docs-meta">
                      <span className="chip docs-dept">{doc.department}</span>
                      {typeof doc.size_bytes === "number" && <span>{formatSize(doc.size_bytes)}</span>}
                      <span>Added {formatDate(doc.created_at.slice(0, 10))}</span>
                      {doc.owner && <span>Owner: {doc.owner}</span>}
                      {doc.verified_at && <span>Checked {formatDate(doc.verified_at.slice(0, 10))}</span>}
                      {doc.review === "overdue" && doc.review_by && (
                        <span className="chip chip-warning">Review was due {formatDate(doc.review_by)}</span>
                      )}
                    </p>
                    {doc.status === "flagged" && doc.flag_reasons && doc.flag_reasons.length > 0 && (
                      <p className="muted small">Review reasons: {doc.flag_reasons.join(", ")}</p>
                    )}
                    {((doc.status === "ready" && canAsk(me, doc)) || isAdmin || doc.mine) && (
                    <DocCode doc={doc}>
                    {(toCode) => (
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
                      {codes && doc.status === "ready" && canAsk(me, doc) && toCode}
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-small"
                          id={`review-btn-${doc.id}`}
                          aria-expanded={reviewing === doc.id}
                          onClick={() => setReviewing((cur) => (cur === doc.id ? null : doc.id))}
                          aria-label={`Review ${doc.title}`}
                        >
                          Review
                        </button>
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
                    </DocCode>
                    )}
                    {isAdmin && reviewing === doc.id && (
                      <ReviewForm
                        doc={doc}
                        onClose={() => closeReview(doc.id)}
                        onSave={async (body) => {
                          await api.ai.reviewDocument(doc.id, body);
                          closeReview(doc.id);
                          setNotice(`Saved the review of ${doc.title}.`);
                          await load();
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {isAdmin && docs && departments.length > 0 && missingSamples(docs, departments).length > 0 && (
        <div className="docs-samples">
          <p className="small">
            <b>Want to try Atlas first?</b> Add documents of an invented company: leave, travel, holidays, prices and more. Everybody in your company can then ask about them, except the salary bands, which are for HR. Each title starts with “Sample:”. You can remove them again.
          </p>
          <button type="button" className="btn btn-small" disabled={sampling !== ""} onClick={() => void fill()}>
            {sampling || `Add ${missingSamples(docs, departments).length} sample documents`}
          </button>
        </div>
      )}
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
