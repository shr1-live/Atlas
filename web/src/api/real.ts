import { makeDownload, makeHttp, makeStream, type TokenGetter } from "./http";
import { ApiError } from "./errors";
import { createLocalAgent } from "./local";
import type { Api, AiApi, AskResponse, CoreApi, DocumentUploadResult, LeaveRequest, Page } from "./types";

/**
 * Core's LeaveRequestDto (contracts/atlas-api.openapi.json) names the person user_id and user_name, has updated_at and no
 * row_version, and calls a form request "web". The pages read requester and row_version and say "form", so the real client
 * maps the DTO here, and the reject note is sent as "reason" (RejectBody). Core ignores row_version: a decision is a
 * compare-and-set on the pending status.
 */
type Wire = Record<string, unknown>;
function toRequest(d: Wire): LeaveRequest {
  const { user_id, user_name, updated_at, ...rest } = d;
  const out = { ...rest } as unknown as LeaveRequest;
  if (typeof user_id === "string") out.requester = { id: user_id, display_name: typeof user_name === "string" ? user_name : "" };
  if (out.row_version === undefined) out.row_version = typeof updated_at === "string" ? updated_at : "";
  if ((out.source as string | undefined) === "web") out.source = "form";
  return out;
}

export function createRealApi(
  coreUrl: string,
  aiUrl: string,
  getToken: TokenGetter,
  fetchImpl?: typeof fetch,
): Api {
  const core = makeHttp(coreUrl, getToken, fetchImpl);
  const coreDownload = makeDownload(coreUrl, getToken, fetchImpl);
  const ai = makeHttp(aiUrl, getToken, fetchImpl);
  const aiStream = makeStream(aiUrl, getToken, fetchImpl);
  const year = new Date().getFullYear();

  const coreApi: CoreApi = {
    me: (o) => core("GET", "/api/v1/me", o),
    leaveTypes: (o) => core("GET", "/api/v1/leave/types", o),
    balance: (o) => core("GET", `/api/v1/leave/balance?year=${year}`, o),
    teamCalendar: (o) => core("GET", "/api/v1/team/calendar", o),
    listRequests: async (scope, status, o) => {
      const page = await core<Page<Wire>>(
        "GET",
        `/api/v1/leave/requests?scope=${scope}${status ? `&status=${status}` : ""}&limit=50`,
        o,
      );
      return { ...page, items: page.items.map(toRequest) };
    },
    createRequest: async (body, key, o) =>
      toRequest(
        await core<Wire>("POST", "/api/v1/leave/requests", {
          body: body.source === "form" ? { ...body, source: "web" } : body,
          headers: { "Idempotency-Key": key },
          ...o,
        }),
      ),
    cancel: async (id, rv, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/cancel`, { body: { row_version: rv }, ...o }),
      ),
    approve: async (id, rv, _note, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/approve`, {
          body: { row_version: rv }, // Core has no approve body; a note would be ignored
          ...o,
        }),
      ),
    reject: async (id, rv, note, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/reject`, {
          body: { reason: note, row_version: rv },
          ...o,
        }),
      ),
    listAdminUsers: (o) => core("GET", "/api/v1/admin/users", o),
    listAudit: (q, o) => {
      const p = new URLSearchParams();
      if (q?.entity_type) p.set("entity_type", q.entity_type);
      if (q?.cursor) p.set("cursor", q.cursor);
      p.set("limit", String(q?.limit ?? 25));
      return core("GET", `/api/v1/audit?${p.toString()}`, o);
    },
    exportAuditCsv: (q, o) =>
      coreDownload(`/api/v1/audit/export${q?.entity_type ? `?entity_type=${encodeURIComponent(q.entity_type)}` : ""}`, o?.signal),
    setUserStatus: (id, status, o) =>
      core("PATCH", `/api/v1/admin/users/${encodeURIComponent(id)}`, { body: { status }, ...o }),
    listInvites: (o) => core("GET", "/api/v1/admin/invites", o),
    createInvite: (body, o) => core("POST", "/api/v1/admin/invites", { body, ...o }),
    revokeInvite: (id, o) => core("DELETE", `/api/v1/admin/invites/${encodeURIComponent(id)}`, o),
    acceptInvite: (body, o) => core("POST", "/api/v1/invites/accept", { body, ...o }),
    requestAccess: (body, o) => core("POST", "/api/v1/access-requests", { body, ...o }),
    listAccessRequests: (status, o) => core("GET", `/api/v1/access-requests?status=${status ?? "pending"}&limit=100`, o),
    approveAccessRequest: (id, body, o) =>
      core("POST", `/api/v1/access-requests/${encodeURIComponent(id)}/approve`, { body, ...o }),
    rejectAccessRequest: (id, o) => core("POST", `/api/v1/access-requests/${encodeURIComponent(id)}/reject`, o),
    setup: {
      overview: (y, o) => core("GET", `/api/v1/admin/setup${y ? `?year=${encodeURIComponent(String(y))}` : ""}`, o),
      renameOrg: (name, o) => core("PATCH", "/api/v1/admin/org", { body: { name }, ...o }),
      createDepartment: (name, o) => core("POST", "/api/v1/admin/departments", { body: { name }, ...o }),
      renameDepartment: (id, name, o) =>
        core("PATCH", `/api/v1/admin/departments/${encodeURIComponent(id)}`, { body: { name }, ...o }),
      createLeaveType: (body, o) => core("POST", "/api/v1/admin/leave-types", { body, ...o }),
      updateLeaveType: (id, body, o) =>
        core("PATCH", `/api/v1/admin/leave-types/${encodeURIComponent(id)}`, { body, ...o }),
      addHoliday: (date, name, o) => core("POST", "/api/v1/admin/holidays", { body: { date, name }, ...o }),
      removeHoliday: (date, o) => core("DELETE", `/api/v1/admin/holidays/${encodeURIComponent(date)}`, o),
      applyAllowance: (body, o) => core("POST", "/api/v1/admin/allowance", { body, ...o }),
      setUserBalance: (userId, body, o) =>
        core("PUT", `/api/v1/admin/users/${encodeURIComponent(userId)}/balances`, { body, ...o }),
    },
    chats: {
      list: (o) => core("GET", "/api/v1/chats", o),
      get: (id, o) => core("GET", `/api/v1/chats/${encodeURIComponent(id)}`, o),
      save: (id, body, o) => core("PUT", `/api/v1/chats/${encodeURIComponent(id)}`, { body, ...o }),
      remove: (id, o) => core("DELETE", `/api/v1/chats/${encodeURIComponent(id)}`, o),
      removeAll: (o) => core("DELETE", "/api/v1/chats", o),
    },
  };

  const askBody = (question: string, o?: { documentId?: string; provider?: string }) => ({
    question,
    ...(o?.documentId ? { document_id: o.documentId } : {}),
    ...(o?.provider ? { provider: o.provider } : {}), // only when the person picked one
  });
  const aiApi: AiApi = {
    ask: (question, o) =>
      ai("POST", "/v1/ask", { body: askBody(question, o), signal: o?.signal }),
    askContext: (question, o) =>
      ai("POST", "/v1/ask/context", { body: { question, document_id: o?.documentId ?? null }, signal: o?.signal }),
    llmStatus: (o) => ai("GET", "/v1/llm/status", o),
    askStream: async (question, o) => {
      const body = askBody(question, o);
      let final: AskResponse | null = null;
      let failure: ApiError | null = null;
      const ok = await aiStream(
        "/v1/ask/stream",
        body,
        ({ event, data }) => {
          const d = (data ?? {}) as Record<string, unknown>;
          if (event === "status" && (d.phase === "searching" || d.phase === "writing")) o.onEvent({ type: "status", phase: d.phase });
          else if (event === "delta" && typeof d.text === "string") o.onEvent({ type: "delta", text: d.text });
          else if (event === "reset") o.onEvent({ type: "reset" });
          else if (event === "stats" && typeof d.tokens === "number")
            o.onEvent({ type: "stats", tokens: d.tokens, tokens_per_s: typeof d.tokens_per_s === "number" ? d.tokens_per_s : null });
          else if (event === "done") final = data as AskResponse;
          else if (event === "error")
            failure = new ApiError({
              status: typeof d.status === "number" ? d.status : 500,
              code: typeof d.code === "string" ? d.code : "stream_error",
              message: typeof d.message === "string" ? d.message : "",
              requestId: typeof d.request_id === "string" ? d.request_id : null,
            });
        },
        o.signal,
      );
      // No stream route on this server: the plain call gives the same answer, all at once.
      if (ok === null) return ai("POST", "/v1/ask", { body, signal: o.signal });
      if (failure) throw failure;
      if (!final) throw new ApiError({ status: 0, code: "network", message: "The answer stopped before it finished." });
      return final;
    },
    leaveDraft: (text, key, o) => ai("POST", "/v1/leave/draft", { body: key ? { text, key } : { text }, ...o }),
    feedback: (request_id, helpful, o) => ai("POST", "/v1/feedback", { body: { request_id, helpful }, ...o }),
    listDocuments: (o) => ai("GET", "/v1/documents", o),
    uploadDocument: (input, o) => {
      const form = new FormData();
      form.append("file", input.file, input.file.name);
      form.append("department", input.department);
      form.append("title", input.title ?? "");
      form.append("visibility", input.visibility ?? "department");
      form.append("async", "1"); // index in the background: the answer is a job to poll, not a minute-long wait
      return ai<DocumentUploadResult | { job_id: string }>("POST", "/v1/documents", { form, signal: o?.signal }).then(
        async (first) => {
          if (!("job_id" in first)) return first; // an older server answered in one go
          const deadline = Date.now() + 5 * 60_000;
          for (;;) {
            if (o?.signal?.aborted) throw new ApiError({ status: 0, code: "aborted", message: "Upload cancelled." });
            await new Promise((r) => setTimeout(r, 1500));
            const job = await ai<{ status: string; result?: DocumentUploadResult; error?: { code: string; message: string } }>(
              "GET",
              `/v1/documents/jobs/${encodeURIComponent(first.job_id)}`,
              { signal: o?.signal },
            ).catch(async (e: unknown) => {
              if (e instanceof ApiError && e.status === 429) {
                // too many calls just now: the job is still running, so wait as asked and look again
                await new Promise((r) => setTimeout(r, Math.min((e.retryAfter ?? 5) * 1000, 30_000)));
                return { status: "processing" } as { status: string; result?: DocumentUploadResult; error?: { code: string; message: string } };
              }
              if (e instanceof ApiError && e.status === 404)
                throw new ApiError({ status: 404, code: "upload_lost", message: "Atlas restarted while indexing. Please upload the file again." });
              throw e;
            });
            if (job.status === "done" && job.result) return job.result;
            if (job.status === "failed")
              throw new ApiError({ status: 422, code: job.error?.code ?? "indexing_failed", message: job.error?.message ?? "Atlas could not index this file." });
            if (Date.now() > deadline)
              throw new ApiError({ status: 504, code: "timeout", message: "Indexing is taking too long. Check the Documents list in a minute." });
          }
        },
      );
    },
    deleteDocument: (id, o) => ai("DELETE", `/v1/documents/${encodeURIComponent(id)}`, o),
    adminStats: (days, o) => ai("GET", `/v1/admin/stats?days=${encodeURIComponent(String(days))}`, o),
  };

  const ping = async (base: string, path: string) => {
    try {
      await (fetchImpl ?? fetch)(base.replace(/\/+$/, "") + path);
    } catch {
      /* waking is best effort */
    }
  };

  return {
    core: coreApi,
    ai: aiApi,
    local: createLocalAgent(fetchImpl),
    wake: async () => {
      await Promise.all([ping(coreUrl, "/health/ready"), ping(aiUrl, "/health/live")]);
    },
  };
}
