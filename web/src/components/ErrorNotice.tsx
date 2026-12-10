import { ApiError, describeError, errorTitle } from "../api";

/** One place that shows an API failure: plain message, reference id, optional retry. `message` replaces the default words. */
export function ErrorNotice({ error, onRetry, message }: { error: unknown; onRetry?: () => void; message?: string }) {
  const api = error instanceof ApiError ? error : null;
  const kind = api?.status === 404 ? "notfound" : api?.status === 403 ? "forbidden" : "error";
  return (
    <div className={`notice notice-${kind}`} role="alert" data-kind={kind}>
      <p className="notice-title">
        {errorTitle(error) ??
          (kind === "notfound" ? "Not found" : kind === "forbidden" ? "Not allowed" : "Something went wrong")}
      </p>
      <p>{message ?? describeError(error)}</p>
      {api?.requestId && <p className="muted small">Reference: {api.requestId}</p>}
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
