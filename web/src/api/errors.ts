export interface ErrorDetail {
  field?: string;
  issue?: string;
}

/** The standard error body is {error:{code,message,request_id,details?}}. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: ErrorDetail[];
  readonly retryAfter: number | null;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    requestId?: string | null;
    details?: ErrorDetail[];
    retryAfter?: number | null;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId ?? null;
    this.details = init.details ?? [];
    this.retryAfter = init.retryAfter ?? null;
  }
}

export function isAbort(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError";
}

/** Turn any failed Response into an ApiError. Never throws, tolerates non-JSON bodies. */
export async function errorFromResponse(res: Response): Promise<ApiError> {
  let code = "http_" + res.status;
  let message = "";
  let requestId: string | null = res.headers.get("X-Request-Id");
  let details: ErrorDetail[] = [];
  try {
    const body: unknown = await res.json();
    const e = (body as { error?: Record<string, unknown> } | null)?.error;
    if (e && typeof e === "object") {
      if (typeof e.code === "string") code = e.code;
      if (typeof e.message === "string") message = e.message;
      if (typeof e.request_id === "string") requestId = e.request_id;
      if (Array.isArray(e.details)) details = e.details as ErrorDetail[];
    }
  } catch {
    /* not JSON: keep the defaults */
  }
  const ra = Number(res.headers.get("Retry-After"));
  return new ApiError({
    status: res.status,
    code,
    message,
    requestId,
    details,
    retryAfter: Number.isFinite(ra) && ra > 0 ? ra : null,
  });
}

/** Short headings for known API codes; anything else keeps the generic heading. */
const CODE_TITLE: Record<string, string> = {
  insufficient_balance: "Not enough leave days",
  too_many_days: "Too many days in one request",
  overlapping_request: "You already have leave on these dates",
  stale_version: "This request has changed",
  duplicate_document: "Already uploaded",
  duplicate_department: "This department already exists",
  duplicate_leave_type: "This leave type already exists",
  duplicate_holiday: "There is already a holiday on this date",
  below_used: "Fewer days than already used",
};

export function errorTitle(err: unknown): string | null {
  return err instanceof ApiError ? (CODE_TITLE[err.code] ?? null) : null;
}

/** The words shown to a person. 404 and 403 are deliberately different. */
export function describeError(err: unknown): string {
  if (!(err instanceof ApiError)) {
    return "Something went wrong. Try again.";
  }
  if (err.code === "insufficient_balance")
    return "You do not have enough leave days left for these dates. Choose fewer days or a different leave type.";
  switch (err.status) {
    case 0:
      return "We could not reach the server. Check your connection and try again.";
    case 401:
      return "Your session has ended. Sign in again.";
    case 403:
      return err.message || "You are not allowed to do this.";
    case 404:
      return "We could not find this. It may not exist, or it may not be visible to you.";
    case 429:
      return err.retryAfter
        ? `Too many requests in a short time. Try again in ${err.retryAfter} seconds.`
        : "Too many requests in a short time. Try again soon.";
    case 503:
      return err.message || "The service is starting or busy. Try again in a moment.";
    default:
      return err.message || "Something went wrong. Try again.";
  }
}
