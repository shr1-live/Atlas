import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { DocumentRecord, DocumentUploadInput, Me } from "../api";
import { formatSize } from "../lib/format";
import { ACCEPT, ALLOWED_TEXT, uploadDepartments, validateUpload } from "../lib/upload";

/**
 * The small "attach a document" panel under the composer. Departments are limited to the person's own (admins: all they
 * can see, plus a whole-company option). The API checks the same rules again.
 */
export function AttachPanel({
  me,
  docs,
  onCancel,
  onUpload,
}: {
  me: Me;
  docs: DocumentRecord[] | null;
  onCancel: () => void;
  onUpload: (input: DocumentUploadInput) => void;
}) {
  const options = uploadDepartments(me, docs);
  const [file, setFile] = useState<File | null>(null);
  const [department, setDepartment] = useState(options.length === 1 ? options[0].slug : "");
  const [title, setTitle] = useState("");
  const [org, setOrg] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const isAdmin = me.role === "admin";

  useEffect(() => fileRef.current?.focus(), []);

  const errs = showErrors ? validateUpload(file, department) : {};
  const fileProblem = file ? validateUpload(file, "x").file : undefined;

  function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (!file || Object.keys(validateUpload(file, department)).length > 0) return;
    onUpload({
      file,
      department,
      title: title.trim() || undefined,
      visibility: isAdmin && org ? "org" : "department",
    });
  }

  function onKey(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  }

  const fileErr = errs.file ?? fileProblem;
  return (
    <form id="attach-panel" className="attach-panel" aria-labelledby="attach-h" noValidate onSubmit={submit} onKeyDown={onKey}>
      <h2 id="attach-h">Attach a document</h2>
      <p className="muted small" id="att-file-hint">
        {ALLOWED_TEXT}. Text is read from the file; scanned pages and images have no text to read.
      </p>
      <div className="field">
        <label htmlFor="att-file">File</label>
        <input
          ref={fileRef}
          id="att-file"
          type="file"
          accept={ACCEPT}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setShowErrors(false);
          }}
          aria-invalid={fileErr ? true : undefined}
          aria-describedby={fileErr ? "att-file-hint att-file-err" : "att-file-hint"}
        />
        {file && !fileErr && <span className="muted small">{`${file.name} (${formatSize(file.size)})`}</span>}
        {fileErr && (
          <span id="att-file-err" className="field-error">
            {fileErr}
          </span>
        )}
      </div>
      <div className="field">
        <label htmlFor="att-dept">Department</label>
        <select
          id="att-dept"
          value={department}
          onChange={(e) => {
            setDepartment(e.target.value);
            setShowErrors(false);
          }}
          aria-invalid={errs.department ? true : undefined}
          aria-describedby={errs.department ? "att-dept-err" : undefined}
        >
          <option value="">Choose a department</option>
          {options.map((d) => (
            <option key={d.slug} value={d.slug}>
              {d.name}
            </option>
          ))}
        </select>
        {errs.department && (
          <span id="att-dept-err" className="field-error">
            {errs.department}
          </span>
        )}
        {options.length === 0 && (
          <span className="muted small">You are not in a department yet, so you cannot add documents. Ask your admin.</span>
        )}
      </div>
      {isAdmin && (
        <label className="check">
          <input type="checkbox" checked={org} onChange={(e) => setOrg(e.target.checked)} />
          Share with the whole company
        </label>
      )}
      <div className="field">
        <label htmlFor="att-title">Title (optional)</label>
        <input id="att-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="attach-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Upload
        </button>
      </div>
    </form>
  );
}
